import { conversationToolIds } from '../../conversationTools/conversationToolDeclarations';
import {
  acceptsGeneratedSaveTarget,
  generatedSaveDeclaration,
} from '../../conversationTools/generatedSaveDeclarations';
import type {
  LocalActionTool,
  MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import type { GroundedRagAnswer } from '../../ragConversation/task';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import { openSavedGeneratedReportReferences } from '../../memory/openSavedGeneratedReportReferences';
import { UnwrittenSaveError } from '../../storage/unwrittenSave';
import { t } from '../../i18n';
import { reportBookmarkAvailable } from './conversationSaveAvailability';

type Confirm = NonNullable<
  MultiAgentWorkflowOptions<GroundedRagAnswer>['confirmTerminalLocalAction']
>;
type Operation = NonNullable<Parameters<LocalActionTool['authorize']>[2]>;

/** The model chooses whether to request a bookmark, not its identity or content. */
export function conversationHealthSummaryBookmarkAction(
  observer?: RagConversationObserver,
  expectedRunId?: string,
) {
  const ordinary = observer?.reportBookmark;
  const possibility = !ordinary ? observer?.possibilityBookmark : undefined;
  const bookmark = ordinary ?? possibility;
  const confirm = observer?.confirmHistorySave;
  let committed = false;
  let approved: { signal: AbortSignal; operation?: Operation } | undefined;
  if (
    !reportBookmarkAvailable(observer, expectedRunId) ||
    !observer ||
    !bookmark ||
    !confirm
  )
    return {
      actions: [] as LocalActionTool[],
      committed: () => false,
      confirmTerminal: undefined,
    };
  const daily = ordinary?.kind === 'daily-report';
  const current = (signal: AbortSignal) =>
    !signal.aborted &&
    observer.liveSaveCurrent?.() !== false &&
    observer.templateProposalOwner?.current() !== false &&
    bookmark.current() &&
    observer.expectedConversationModel?.isCurrent?.() !== false;
  const terminal = Boolean(expectedRunId);
  const toolId = daily
    ? conversationToolIds.dailyReport
    : possibility
      ? conversationToolIds.possibilities
      : conversationToolIds.healthSummary;
  const { description, parameters: inputSchema } =
    generatedSaveDeclaration(toolId)!;
  const [target] = inputSchema.properties.target.enum;
  const exactTarget = (value: unknown) =>
    acceptsGeneratedSaveTarget(toolId, value);
  const version = terminal ? '2' : '1';
  let pending:
    | {
        signal: AbortSignal;
        operation: Operation;
        readback: () => Promise<unknown>;
      }
    | undefined;
  const confirmTerminal: Confirm | undefined = terminal
    ? async offer => {
        const receipt = pending;
        if (
          !receipt ||
          offer.signal !== receipt.signal ||
          offer.operationRunId !== receipt.operation.operationRunId ||
          offer.operationKey !== receipt.operation.operationKey ||
          offer.toolId !== toolId ||
          offer.toolVersion !== version ||
          !exactTarget(offer.input) ||
          !current(offer.signal)
        )
          return;
        pending = undefined;
        // A successful write reports only the same protected artifact that can
        // still be reopened. Never send a receipt or original back to the model.
        if (!(await receipt.readback()) || !current(offer.signal)) return;
        committed = true;
        return {
          committed: true,
          value: {
            answer: t('savedMemory.generatedReportSaved'),
            answerKind: 'conversation',
          },
        };
      }
    : undefined;
  const actions: LocalActionTool[] = [
    {
      id: toolId,
      version,
      ...(terminal ? { completion: 'host_terminal' as const } : {}),
      description,
      inputSchema,
      parseInput(value) {
        return exactTarget(value) ? { target } : undefined;
      },
      async authorize(value, signal, operation) {
        approved = undefined;
        if (
          committed ||
          pending ||
          !current(signal) ||
          !exactTarget(value) ||
          (terminal &&
            (!operation || operation.operationRunId !== expectedRunId))
        )
          return false;
        if (
          (possibility && !(await possibility.confirmProtected())) ||
          !current(signal) ||
          !(await confirm(
            t(
              daily
                ? 'savedMemory.generatedReportDaily'
                : possibility
                  ? 'savedMemory.bookmarkDiseasePossibilities'
                  : 'savedMemory.generatedReportHealthSummary',
            ),
            signal,
          )) ||
          !current(signal)
        )
          return false;
        approved = { signal, operation: terminal ? operation : undefined };
        return true;
      },
      async execute({ input, signal, operationRunId, operationKey }) {
        const grant = approved;
        approved = undefined;
        if (
          grant?.signal !== signal ||
          !current(signal) ||
          !exactTarget(input) ||
          (terminal &&
            (!grant.operation ||
              grant.operation.operationRunId !== operationRunId ||
              grant.operation.operationKey !== operationKey))
        )
          throw new UnwrittenSaveError(
            'The original report has not been confirmed.',
          );
        const storage = await openSavedGeneratedReportReferences();
        if (!current(signal))
          throw new UnwrittenSaveError('The original report is unavailable.');
        const parameters = {
          artifactId: bookmark.artifactId,
          lease: bookmark.lease,
          current: () => current(signal),
        };
        const saved = possibility
          ? await storage.bookmarkConversationPossibility({
              ...parameters,
              createdAt: possibility.createdAt,
              confirmProtected: possibility.confirmProtected,
            })
          : daily
            ? await storage.bookmarkDailyReport({
                ...parameters,
                ...(ordinary?.confirmProtection && ordinary?.displayedReport
                  ? {
                      displayedReport: ordinary?.displayedReport,
                      confirmArchivedProtection: ordinary?.confirmProtection,
                    }
                  : {}),
              })
            : await storage.bookmarkHealthSummary(parameters);
        // Every bookmark writer reports false only for a refusal without a commit.
        if (!saved)
          throw new UnwrittenSaveError('The original report is unavailable.');
        if (grant.operation) {
          pending = {
            signal,
            operation: grant.operation,
            readback: async () => {
              if (possibility)
                return storage.readBookmarkedConversationPossibility(
                  bookmark.artifactId,
                  {
                    current: parameters.current,
                    confirmProtected: possibility.confirmProtected,
                    expected: possibility,
                  },
                );
              if (!daily)
                return storage.readSavedHealthSummaryReference(
                  bookmark.artifactId,
                  parameters.current,
                );
              const original = await storage.readSavedGeneratedReportReference(
                bookmark.artifactId,
                parameters.current,
              );
              const displayed =
                ordinary?.confirmProtection && ordinary?.displayedReport;
              return (
                original &&
                (!displayed ||
                  (original.runId === displayed.runId &&
                    original.revision === displayed.revision &&
                    original.context.identity.key === displayed.identityKey))
              );
            },
          };
        } else {
          committed = true;
        }
        return { items: [], coverage: [], conflicts: [] };
      },
    },
  ];
  return { actions, committed: () => committed, confirmTerminal };
}
