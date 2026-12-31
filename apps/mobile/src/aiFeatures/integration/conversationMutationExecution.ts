import { isUsersOwnRequest } from '../../conversationTools/conversationToolContext';
import type { CapturedVisitQuestionsLinkAdmission } from '../../storage/visitQuestionsLinkBookmark';
import { conversationVisitQuestionsBookmarkAction } from './conversationVisitQuestionsBookmarkAction';
import { conversationPriorAuthoredMemoryAction } from './conversationPriorAuthoredMemoryAction';
import {
  composeConversationTerminalConfirm,
  settleConversationMemoryReceipt,
} from './conversationMemoryReceipts';
import { conversationAuthoredMemoryAction } from './conversationAuthoredMemoryAction';
import { conversationHealthSummaryBookmarkAction } from './conversationHealthSummaryBookmarkAction';
import { conversationAnswerMemoryAction } from './conversationAnswerMemoryAction';
import { conversationHistoryAction } from './conversationHistoryAction';
import {
  bindConversationPhotoExecution,
  prepareConversationPhoto,
} from './conversationPhotoService';
import type { ConversationEntryContext } from './conversationIntent';
import type { FreshConversationHistory } from './freshConversationDialogue';
import type { RagConversationObserver } from '../../ragConversation/service';
import { conversationToolIds as ids } from '../../conversationTools/conversationToolDeclarations';
import { offerConversationTools } from '../../conversationTools/conversationToolOffer';
import { describeConversationToolRequest } from '../../conversationTools/conversationToolRequest';
import {
  conversationSaveTargets,
  type ConversationSaveId,
  type ConversationSaveRequest,
} from './conversationSaveTargets';
import { bindBesideDeclared } from '../../conversationTools/offeredToolCompletion';
import { missingGeneratedSave } from '../../conversationTools/generatedSaveRequest';
import { t } from '../../i18n';
type PhotoBind = Parameters<typeof bindConversationPhotoExecution>[3];
/** Preserve the existing photo transfer contract while adding local-only actions. */
export function conversationMutationExecution(input: {
  baseExecution: ConversationSaveRequest['baseExecution'];
  readFacts?: Pick<
    Parameters<typeof describeConversationToolRequest>[0],
    'searchConsent'
  >;
  photo: RagConversationObserver['photoInput'];
  photoEvidence: Awaited<ReturnType<typeof prepareConversationPhoto>>;
  selected: PhotoBind['selected'];
  data: PhotoBind['data'];
  registry: PhotoBind['registry'];
  observer?: RagConversationObserver;
  question: string;
  history: FreshConversationHistory;
  currentHistory?: () => FreshConversationHistory;
  standingAuthoredNote?: boolean;
  visitQuestionsLinkAdmission?: CapturedVisitQuestionsLinkAdmission;
  remoteMemory?: boolean | ConversationEntryContext;
}) {
  const {
    baseExecution,
    photo,
    selected,
    data,
    registry,
    observer,
    question,
    history,
  } = input;
  let lanes = conversationSaveTargets(input);
  const { runId } = lanes;
  // The shared builder lists every save. A save below is bound exactly when
  // the request has a current target for it; it still proves its owner, lease
  // and consent again when it runs. Without a target it stays listed and
  // answers with its declared result.
  const offer = offerConversationTools(
    describeConversationToolRequest({
      observer,
      selected,
      ...input.readFacts,
    }),
  );
  const binds = (id: ConversationSaveId) =>
    offer.offers(id) && Boolean(lanes.targets[id]);
  const ordinaryMemorySidecar =
    binds(ids.ordinaryMemory) && runId && lanes.owner
      ? observer?.bindOrdinaryMemorySidecar?.(runId, lanes.owner)
      : undefined;
  // Installing the owner watch can fail after the readiness check. Do
  // not retry the binding.
  if (binds(ids.ordinaryMemory) && !ordinaryMemorySidecar) {
    // The same owner might also have retired a bookmark or a statement.
    // Read those targets again without installing a second watch.
    lanes = conversationSaveTargets({
      ...input,
      observer: { ...observer, bindOrdinaryMemorySidecar: undefined },
    });
  }
  const reportBookmark = [
    ids.dailyReport,
    ids.healthSummary,
    ids.possibilities,
  ].some(binds)
    ? conversationHealthSummaryBookmarkAction(observer, runId)
    : undefined;
  const visitBookmark = binds(ids.visitQuestions)
    ? conversationVisitQuestionsBookmarkAction(
        observer,
        runId,
        input.visitQuestionsLinkAdmission,
      )
    : undefined;
  const authoredMemory = binds(ids.currentStatement)
    ? conversationAuthoredMemoryAction({
        data,
        observer,
        question,
        terminal: lanes.authoredTerminal,
        ...lanes.standing,
      })
    : undefined;
  const answerMemory = binds(ids.answer)
    ? conversationAnswerMemoryAction(lanes.answer)
    : undefined;
  const priorAuthored =
    binds(ids.priorStatement) && observer && runId
      ? conversationPriorAuthoredMemoryAction({
          data,
          observer,
          question,
          history,
          currentHistory: input.currentHistory,
          runId,
        })
      : undefined;
  const confirmTerminalLocalAction = composeConversationTerminalConfirm(
    {
      [ids.currentStatement]: authoredMemory?.confirmTerminal,
      ...(priorAuthored
        ? { [priorAuthored.action.id]: priorAuthored.confirmTerminal }
        : {}),
      ...(reportBookmark
        ? {
            [ids.dailyReport]: reportBookmark.confirmTerminal,
            [ids.healthSummary]: reportBookmark.confirmTerminal,
            [ids.possibilities]: reportBookmark.confirmTerminal,
          }
        : {}),
      [ids.visitQuestions]: visitBookmark?.confirmTerminal,
    },
    answerMemory?.confirmTerminal,
  );
  let historyCommitted = false;
  const actions = offer.select([
    ...(ordinaryMemorySidecar ? [ordinaryMemorySidecar] : []),
    ...(binds(ids.statedMemory)
      ? conversationHistoryAction({
          data,
          registry,
          observer,
          question,
          admittedQuestions: history.priorTurns.map(turn => turn.question),
          currentAdmittedQuestions:
            input.currentHistory &&
            (() =>
              input.currentHistory!().priorTurns.map(turn => turn.question)),
          onCommitted: () => {
            historyCommitted = true;
          },
        })
      : []),
    ...(priorAuthored ? [priorAuthored.action] : []),
    ...(authoredMemory ? authoredMemory.actions : []),
    ...(answerMemory ? answerMemory.actions : []),
    ...(reportBookmark ? reportBookmark.actions : []),
    ...(visitBookmark ? visitBookmark.actions : []),
  ]);
  const execution = {
    ...baseExecution,
    ...(confirmTerminalLocalAction ? { confirmTerminalLocalAction } : {}),
    ...bindBesideDeclared(baseExecution, actions),
  };
  const disposeAnswerMemory = () => {
    answerMemory?.dispose?.();
    authoredMemory?.dispose();
    priorAuthored?.dispose();
  };
  // Say so before the model can claim a save that has no stored original.
  const missingTarget =
    !photo &&
    isUsersOwnRequest(observer) &&
    !observer?.selectedRecordingTranscript &&
    missingGeneratedSave(question, actions)
      ? {
          status: 'answer' as const,
          citations: [],
          answer: t('savedMemory.missingGeneratedTarget'),
          missingSaveTarget: true as const,
        }
      : undefined;
  if (missingTarget) disposeAnswerMemory();
  // Photo turns cannot silently use OCR as a user-authored history statement.
  return {
    /** The shared builder's list, which no save target changes. */
    toolOffer: offer,
    missingTarget,
    execution: photo
      ? bindConversationPhotoExecution(
          baseExecution,
          photo,
          input.photoEvidence!,
          {
            selected,
            data,
            registry,
            sessionVersion: observer!.retentionSession!.version,
          },
        )
      : execution,
    disposeAnswerMemory,
    memorySaved() {
      const receipt = settleConversationMemoryReceipt({
        authored:
          priorAuthored && priorAuthored.receipt() !== 'not_attempted'
            ? priorAuthored.receipt()
            : authoredMemory?.receipt(),
        priorAnswer: answerMemory?.receipt(),
        reportCommitted: Boolean(
          reportBookmark?.committed() || visitBookmark?.committed(),
        ),
        reportRefused: visitBookmark?.refused(),
        historyCommitted,
      });
      if (receipt !== 'not_attempted') return receipt;
      return observer?.memoryCommand ? 'command-not-saved' : receipt;
    },
  };
}
