import type {
  LocalActionTool,
  MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import { conversationToolIds } from '../../conversationTools/conversationToolDeclarations';
import {
  acceptsGeneratedSaveTarget,
  generatedSaveDeclaration,
} from '../../conversationTools/generatedSaveDeclarations';
import { UnwrittenSaveError } from '../../storage/unwrittenSave';
import { t } from '../../i18n';
import { visitQuestionsBookmarkAvailable } from './conversationSaveAvailability';
import { openSavedGeneratedReportReferences } from '../../memory/openSavedGeneratedReportReferences';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import type { GroundedRagAnswer } from '../../ragConversation/task';
import type {
  CapturedVisitQuestionsLinkAdmission,
  VisitQuestionsLinkWriteReceipt,
} from '../../storage/visitQuestionsLinkBookmark';

const target = 'preceding_visit_questions';
const toolId = conversationToolIds.visitQuestions;
const version = '2';

const declared = generatedSaveDeclaration(toolId)!;
const exactTarget = (value: unknown) =>
  acceptsGeneratedSaveTarget(toolId, value);

type Confirm = NonNullable<
  MultiAgentWorkflowOptions<GroundedRagAnswer>['confirmTerminalLocalAction']
>;
type Operation = NonNullable<Parameters<LocalActionTool['authorize']>[2]>;

/** Live additionally requires a foreground decision for this exact link. */
export function conversationVisitQuestionsBookmarkAction(
  observer?: RagConversationObserver,
  expectedRunId?: string,
  admission?: CapturedVisitQuestionsLinkAdmission,
) {
  const bookmark = observer?.visitQuestionsBookmark;
  const modelOwner = observer?.templateProposalOwner;
  let committed = false;
  let approved: { signal: AbortSignal; operation: Operation } | undefined;
  let pending:
    | {
        signal: AbortSignal;
        operation: Operation;
        receipt: VisitQuestionsLinkWriteReceipt;
      }
    | undefined;
  if (
    !visitQuestionsBookmarkAvailable(observer, expectedRunId, admission) ||
    !observer ||
    !bookmark ||
    !admission ||
    !expectedRunId ||
    !modelOwner
  )
    return {
      actions: [] as LocalActionTool[],
      committed: () => false,
      confirmTerminal: undefined,
    };
  const current = (signal: AbortSignal) =>
    !signal.aborted &&
    observer.liveSaveCurrent?.() !== false &&
    bookmark.current() &&
    admission.isCurrent() &&
    modelOwner.current() &&
    observer.expectedConversationModel?.isCurrent?.() !== false;
  const confirmTerminal: Confirm = async offer => {
    const staged = pending;
    if (
      !staged ||
      offer.signal !== staged.signal ||
      offer.operationRunId !== staged.operation.operationRunId ||
      offer.operationKey !== staged.operation.operationKey ||
      offer.toolId !== toolId ||
      offer.toolVersion !== version ||
      !exactTarget(offer.input) ||
      !current(offer.signal)
    )
      return;
    pending = undefined;
    try {
      return await staged.receipt.confirmTerminalReadback({
        current: () => current(offer.signal),
        confirmProtected: bookmark.confirmProtected,
        accept: () => {
          committed = true;
          return {
            committed: true,
            value: {
              answer: t('savedMemory.generatedReportSaved'),
              answerKind: 'conversation',
            },
          };
        },
      });
    } catch {
      return undefined;
    }
  };
  const actions: LocalActionTool[] = [
    {
      id: toolId,
      version,
      completion: 'host_terminal',
      description: declared.description,
      inputSchema: declared.parameters,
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
          !operation ||
          operation.operationRunId !== expectedRunId
        )
          return false;
        if (
          !(await modelOwner.recheck(signal).catch(() => false)) ||
          !current(signal) ||
          (await bookmark.confirmProtected().catch(() => false)) !== true ||
          !current(signal) ||
          (await admission.confirmDevice().catch(() => false)) !== true ||
          !current(signal)
        )
          return false;
        if (
          observer.expectedVoiceSelection &&
          (!(await observer.confirmHistorySave?.(
            t('savedMemory.generatedReportVisitQuestions'),
            signal,
          )) ||
            !current(signal))
        )
          return false;
        approved = { signal, operation };
        return true;
      },
      async execute({ input, signal, operationRunId, operationKey }) {
        const grant = approved;
        approved = undefined;
        if (
          grant?.signal !== signal ||
          !current(signal) ||
          !exactTarget(input) ||
          grant.operation.operationRunId !== operationRunId ||
          grant.operation.operationKey !== operationKey
        )
          throw new UnwrittenSaveError(
            'The original visit questions are unavailable.',
          );
        const storage = await openSavedGeneratedReportReferences();
        if (!current(signal))
          throw new UnwrittenSaveError(
            'The original visit questions are unavailable.',
          );
        const receipt = await storage.bookmarkAutomaticVisitQuestions({
          artifactId: bookmark.artifactId,
          displayed: bookmark.displayed,
          lease: bookmark.lease,
          current: () => current(signal),
          admission,
          confirmProtected: bookmark.confirmProtected,
        });
        if (!receipt)
          throw new UnwrittenSaveError(
            'The original visit questions are unavailable.',
          );
        // The link is committed here, so a lost owner leaves the result unknown.
        if (!current(signal))
          throw new Error('The original visit questions are unavailable.');
        pending = { signal, operation: grant.operation, receipt };
        return { items: [], coverage: [], conflicts: [] };
      },
    },
  ];
  return { actions, committed: () => committed, confirmTerminal };
}
