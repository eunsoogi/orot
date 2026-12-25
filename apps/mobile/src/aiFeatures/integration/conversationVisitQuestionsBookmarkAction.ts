import type {
  LocalActionTool,
  MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import { conversationToolIds } from '../../conversationTools/conversationToolDeclarations';
import {
  acceptsGeneratedSaveTarget,
  generatedSaveDeclaration,
} from '../../conversationTools/generatedSaveDeclarations';
import {
  approvedSaveError,
  createApprovedSaveSession,
  type ApprovedSaveSession,
} from '../../ragConversation/carryOutApprovedSave';
import { templateOwnerSaveHooks } from '../../ragConversation/conversationApprovedSaveLease';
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
  // A save that was started and surely wrote nothing, although no consent is missing.
  let refused = false;
  let approved: { signal: AbortSignal; operation: Operation } | undefined;
  let pending:
    | {
        signal: AbortSignal;
        operation: Operation;
        session: ApprovedSaveSession<VisitQuestionsLinkWriteReceipt>;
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
      refused: () => false,
      confirmTerminal: undefined,
    };
  const sameOwner = () =>
    observer.liveSaveCurrent?.() !== false &&
    bookmark.current() &&
    admission.isCurrent() &&
    (modelOwner.ownerOnly?.() ??
      modelOwner.sameOwner?.() ??
      modelOwner.current()) &&
    observer.expectedConversationModel?.isCurrent?.() !== false;
  const current = (signal: AbortSignal) =>
    !signal.aborted && modelOwner.current() && sameOwner();
  const refuse = () => {
    refused = admission.isCurrent();
    return false;
  };
  const confirmTerminal: Confirm = async offer => {
    const staged = pending;
    if (
      !staged ||
      offer.signal !== staged.signal ||
      offer.operationRunId !== staged.operation.operationRunId ||
      offer.operationKey !== staged.operation.operationKey ||
      offer.toolId !== toolId ||
      offer.toolVersion !== version ||
      !exactTarget(offer.input)
    )
      return;
    pending = undefined;
    try {
      const verified = await staged.session.confirm();
      if (!verified) return undefined;
      committed = true;
      refused = false;
      return {
        committed: true,
        value: {
          answer: t('savedMemory.generatedReportSaved'),
          answerKind: 'conversation',
        },
      };
    } catch {
      return undefined;
    } finally {
      staged.session.finish();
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
        if (committed || pending) return false;
        if (
          !current(signal) ||
          !exactTarget(value) ||
          !operation ||
          operation.operationRunId !== expectedRunId
        )
          return refuse();
        const protection = bookmark.protection();
        const ready = () => current(signal) && protection.intact();
        if (
          !(await modelOwner.recheck(signal).catch(() => false)) ||
          !ready() ||
          !(await protection.confirm()) ||
          !ready()
        )
          return refuse();
        const admitted = await admission.confirmDevice().catch(() => false);
        if (!ready()) return refuse();
        // Only here the permission of the device or the person is what is missing.
        if (
          admitted !== true ||
          (observer.expectedVoiceSelection &&
            !(await observer.confirmHistorySave?.(
              t('savedMemory.generatedReportVisitQuestions'),
              signal,
            )))
        )
          return false;
        // A lock during the question is over; the write proves the device again.
        if (!current(signal)) return refuse();
        approved = { signal, operation };
        return true;
      },
      async execute({ input, signal, operationRunId, operationKey }) {
        const grant = approved;
        approved = undefined;
        refuse();
        if (
          grant?.signal !== signal ||
          signal.aborted ||
          !sameOwner() ||
          !exactTarget(input) ||
          grant.operation.operationRunId !== operationRunId ||
          grant.operation.operationKey !== operationKey
        )
          throw new UnwrittenSaveError(
            'The original visit questions are unavailable.',
          );
        let storedReceipt: VisitQuestionsLinkWriteReceipt | undefined;
        const hooks = templateOwnerSaveHooks(modelOwner);
        const session =
          createApprovedSaveSession<VisitQuestionsLinkWriteReceipt>({
            ...hooks,
            lease: observer.onApprovedSave?.(),
            signal,
            sameOwner,
            // Fresh device and lock-generation check on every foreground attempt.
            recheck:
              hooks.recheck &&
              (async checkSignal => {
                const protection = bookmark.protection();
                return (
                  (await hooks.recheck(checkSignal)) &&
                  (await protection.confirm()) &&
                  (await admission.confirmDevice()) === true &&
                  protection.intact()
                );
              }),
            write: async fence => {
              const protection = bookmark.protection();
              const storage = await openSavedGeneratedReportReferences();
              if (!fence() || !protection.intact()) return undefined;
              let written = false;
              const receipt = await storage.bookmarkAutomaticVisitQuestions({
                artifactId: bookmark.artifactId,
                displayed: bookmark.displayed,
                lease: bookmark.lease,
                current: () =>
                  written ? sameOwner() : fence() && protection.intact(),
                admission,
                confirmProtected: protection.confirm,
              });
              if (!receipt) return undefined;
              written = true;
              storedReceipt = receipt;
              return receipt;
            },
            readback: async fence => {
              if (!storedReceipt) return undefined;
              const protection = bookmark.protection();
              return storedReceipt.confirmTerminalReadback({
                current: () => fence() && protection.intact(),
                confirmProtected: protection.confirm,
                accept: () => storedReceipt!,
              });
            },
          });
        const outcome = await session.write();
        if (outcome.status !== 'committed') {
          session.finish();
          if (outcome.status !== 'refused') refused = false;
          throw approvedSaveError(
            outcome,
            'The original visit questions are unavailable.',
          );
        }
        refused = false;
        pending = { signal, operation: grant.operation, session };
        return { items: [], coverage: [], conflicts: [] };
      },
    },
  ];
  return {
    actions,
    committed: () => committed,
    refused: () => refused,
    confirmTerminal,
  };
}
