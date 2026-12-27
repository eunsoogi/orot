import { conversationToolIds } from '../../conversationTools/conversationToolDeclarations';
import {
  acceptsGeneratedSaveTarget,
  generatedSaveDeclaration,
} from '../../conversationTools/generatedSaveDeclarations';
import type {
  LocalActionTool,
  MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import {
  approvedSaveError,
  createApprovedSaveSession,
  type ApprovedSaveSession,
} from '../../ragConversation/carryOutApprovedSave';
import { templateOwnerSaveHooks } from '../../ragConversation/conversationApprovedSaveLease';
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
  const owner = observer.templateProposalOwner;
  const sameOwner = () =>
    observer.liveSaveCurrent?.() !== false &&
    (owner
      ? (owner.ownerOnly?.() ?? owner.sameOwner?.() ?? owner.current())
      : true) &&
    (possibility ? possibility.sameTarget() : bookmark.current()) &&
    observer.expectedConversationModel?.isCurrent?.() !== false;
  const current = (signal: AbortSignal) =>
    !signal.aborted && (owner ? owner.current() : true) && sameOwner();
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
        session: ApprovedSaveSession<true>;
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
          !exactTarget(offer.input)
        )
          return;
        pending = undefined;
        try {
          // Wait for return/unlock if needed, then prove the stored artifact from disk.
          if (!(await receipt.session.confirm())) return;
          committed = true;
          return {
            committed: true,
            value: {
              answer: t('savedMemory.generatedReportSaved'),
              answerKind: 'conversation',
            },
          };
        } finally {
          receipt.session.finish();
        }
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
          signal.aborted ||
          !sameOwner() ||
          !exactTarget(input) ||
          (terminal &&
            (!grant.operation ||
              grant.operation.operationRunId !== operationRunId ||
              grant.operation.operationKey !== operationKey))
        )
          throw new UnwrittenSaveError(
            'The original report has not been confirmed.',
          );
        const readEntry = async (
          storage: Awaited<
            ReturnType<typeof openSavedGeneratedReportReferences>
          >,
          fence: () => boolean,
        ) => {
          const found = possibility
            ? await storage.readBookmarkedConversationPossibility(
                bookmark.artifactId,
                {
                  current: fence,
                  confirmProtected: async () =>
                    fence() &&
                    (await possibility.confirmProtected()) &&
                    fence(),
                  expected: possibility,
                },
              )
            : !daily
              ? await storage.readSavedHealthSummaryReference(
                  bookmark.artifactId,
                  fence,
                )
              : await storage.readSavedGeneratedReportReference(
                  bookmark.artifactId,
                  fence,
                );
          return found ? (true as const) : undefined;
        };
        const session = createApprovedSaveSession<true>({
          ...templateOwnerSaveHooks(owner),
          lease: observer.onApprovedSave?.(),
          signal,
          sameOwner,
          write: async fence => {
            const storage = await openSavedGeneratedReportReferences();
            if (!fence()) return undefined;
            const parameters = {
              artifactId: bookmark.artifactId,
              lease: bookmark.lease,
              current: fence,
            };
            const saved = possibility
              ? await storage.bookmarkConversationPossibility({
                  ...parameters,
                  createdAt: possibility.createdAt,
                  confirmProtected: async () =>
                    fence() &&
                    (await possibility.confirmProtected()) &&
                    fence(),
                })
              : daily
                ? await storage.bookmarkDailyReport(parameters)
                : await storage.bookmarkHealthSummary(parameters);
            return saved ? (true as const) : undefined;
          },
          readback: async fence => {
            const storage = await openSavedGeneratedReportReferences();
            if (!fence()) return undefined;
            return readEntry(storage, fence);
          },
        });
        const outcome = await session.write();
        if (outcome.status !== 'committed') {
          session.finish();
          throw approvedSaveError(
            outcome,
            'The original report is unavailable.',
          );
        }
        if (grant.operation) {
          pending = { signal, operation: grant.operation, session };
        } else {
          session.finish();
          committed = true;
        }
        return { items: [], coverage: [], conflicts: [] };
      },
    },
  ];
  return { actions, committed: () => committed, confirmTerminal };
}
