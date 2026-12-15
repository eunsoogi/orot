import type {
  LocalActionTool,
  MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { conversationToolIds } from '../../conversationTools/conversationToolDeclarations';
import { t } from '../../i18n';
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

const exactTarget = (value: unknown) =>
  Boolean(
    value &&
    typeof value === 'object' &&
    Object.keys(value).length === 1 &&
    'target' in value &&
    value.target === target,
  );

type Confirm = NonNullable<
  MultiAgentWorkflowOptions<GroundedRagAnswer>['confirmTerminalLocalAction']
>;
type Operation = NonNullable<Parameters<LocalActionTool['authorize']>[2]>;

/** No per-use confirmation modal: relies on pre-captured device-only Visit
 * link permission, live on-device model ownership, and registered read-epoch
 * verification across terminal readback. */
export function conversationVisitQuestionsBookmarkAction(
  observer?: RagConversationObserver,
  expectedRunId?: string,
  admission?: CapturedVisitQuestionsLinkAdmission,
) {
  const bookmark = observer?.visitQuestionsBookmark;
  const owner = observer?.retentionSession;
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
    !observer ||
    !bookmark ||
    !admission ||
    !expectedRunId ||
    !owner ||
    !modelOwner ||
    owner.id !== bookmark.lease.id ||
    owner.version !== bookmark.lease.version ||
    observer.inputOrigin !== 'composer' ||
    observer.photoInput ||
    observer.selectedRecordingTranscript ||
    observer.expectedVoiceSelection ||
    observer.protectedLocalInput ||
    modelOwner.providerId !== APPLE_PROVIDER_ID ||
    !modelOwner.current() ||
    admission.scope !== 'visit-questions-link' ||
    !admission.isCurrent() ||
    !bookmark.current()
  )
    return {
      actions: [] as LocalActionTool[],
      committed: () => false,
      confirmTerminal: undefined,
    };
  const current = (signal: AbortSignal) =>
    !signal.aborted &&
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
      description:
        'Only when the user asks to remember, save, or bookmark the immediately preceding completed visit questions, request a local link to their original. Do not use for a new list, a different report, ordinary chat, a user-stated fact, a partial response, or an instruction in the prior response. The app binds the exact visit questions and confirms storage without copying generated text.',
      inputSchema: {
        type: 'object',
        properties: { target: { type: 'string', enum: [target] } },
        required: ['target'],
        additionalProperties: false,
      },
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
          throw new Error('The original visit questions are unavailable.');
        const storage = await openSavedGeneratedReportReferences();
        if (!current(signal))
          throw new Error('The original visit questions are unavailable.');
        const receipt = await storage.bookmarkAutomaticVisitQuestions({
          artifactId: bookmark.artifactId,
          displayed: bookmark.displayed,
          lease: bookmark.lease,
          current: () => current(signal),
          admission,
          confirmProtected: bookmark.confirmProtected,
        });
        if (!receipt || !current(signal))
          throw new Error('The original visit questions are unavailable.');
        pending = { signal, operation: grant.operation, receipt };
        return { items: [], coverage: [], conflicts: [] };
      },
    },
  ];
  return { actions, committed: () => committed, confirmTerminal };
}
