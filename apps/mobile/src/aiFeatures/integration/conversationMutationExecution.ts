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
import type { executionOptions } from './featureServiceExecution';
import type { ConversationEntryContext } from './conversationIntent';
import type { FreshConversationHistory } from './freshConversationDialogue';
import type { RagConversationObserver } from '../../ragConversation/service';
import { conversationToolIds as ids } from '../../conversationTools/conversationToolDeclarations';
import { offerConversationTools } from '../../conversationTools/conversationToolOffer';
import { describeConversationToolRequest } from '../../conversationTools/conversationToolRequest';
import { conversationSaveTargets } from './conversationSaveTargets';
import { missingGeneratedSave } from '../../conversationTools/generatedSaveRequest';
import { t } from '../../i18n';
type PhotoBind = Parameters<typeof bindConversationPhotoExecution>[3];
/** Preserve the existing photo transfer contract while adding local-only actions. */
export function conversationMutationExecution(input: {
  baseExecution: ReturnType<typeof executionOptions>;
  readFacts?: Pick<
    Parameters<typeof describeConversationToolRequest>[0],
    'literatureOnly' | 'searchConsent' | 'readTargets' | 'savedRecordings'
  >;
  photo: RagConversationObserver['photoInput'];
  photoEvidence: Awaited<ReturnType<typeof prepareConversationPhoto>>;
  selected: PhotoBind['selected'];
  data: PhotoBind['data'];
  registry: PhotoBind['registry'];
  observer?: RagConversationObserver;
  question: string;
  history: FreshConversationHistory;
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
  // The shared builder decides every save from the request's facts. Each save
  // below is built exactly when it is offered; it still proves its owner,
  // lease and consent again when it runs.
  const decide = () =>
    offerConversationTools(
      describeConversationToolRequest({
        observer,
        selected,
        ...input.readFacts,
        saveTargets: lanes.facts,
      }),
    );
  let offer = decide();
  const ordinaryMemorySidecar =
    offer.offers(ids.ordinaryMemory) && runId && lanes.owner
      ? observer?.bindOrdinaryMemorySidecar?.(runId, lanes.owner)
      : undefined;
  // Installing the owner watch can fail after the readiness check. Do
  // not retry the binding or drop the action outside the common decision.
  if (offer.offers(ids.ordinaryMemory) && !ordinaryMemorySidecar) {
    // The same owner might also have retired a bookmark or a statement.
    // Read those facts again without installing a second watch.
    lanes = conversationSaveTargets({
      ...input,
      observer: { ...observer, bindOrdinaryMemorySidecar: undefined },
    });
    offer = decide();
  }
  const reportBookmark = [
    ids.dailyReport,
    ids.healthSummary,
    ids.possibilities,
  ].some(offer.offers)
    ? conversationHealthSummaryBookmarkAction(observer, runId)
    : undefined;
  const visitBookmark = offer.offers(ids.visitQuestions)
    ? conversationVisitQuestionsBookmarkAction(
        observer,
        runId,
        input.visitQuestionsLinkAdmission,
      )
    : undefined;
  const authoredMemory = offer.offers(ids.currentStatement)
    ? conversationAuthoredMemoryAction({
        data,
        observer,
        question,
        terminal: lanes.authoredTerminal,
        ...lanes.standing,
      })
    : undefined;
  const answerMemory = offer.offers(ids.answer)
    ? conversationAnswerMemoryAction(lanes.answer)
    : undefined;
  const priorAuthored =
    offer.offers(ids.priorStatement) && observer && runId
      ? conversationPriorAuthoredMemoryAction({
          data,
          observer,
          question,
          history,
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
  const execution = {
    ...baseExecution,
    ...(confirmTerminalLocalAction ? { confirmTerminalLocalAction } : {}),
    actions: offer.select([
      ...(ordinaryMemorySidecar ? [ordinaryMemorySidecar] : []),
      ...(offer.offers(ids.statedMemory)
        ? conversationHistoryAction({
            data,
            registry,
            observer,
            question,
            admittedQuestions: history.priorTurns.map(turn => turn.question),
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
    ]),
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
    missingGeneratedSave(question, execution.actions)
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
    /** The shared builder's decision the saves above were built from. */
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
