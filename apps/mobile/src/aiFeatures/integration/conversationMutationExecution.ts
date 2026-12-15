import type { CapturedVisitQuestionsLinkAdmission } from '../../storage/visitQuestionsLinkBookmark';
import { conversationVisitQuestionsBookmarkAction } from './conversationVisitQuestionsBookmarkAction';
import { currentStatementReminder } from '../../manualHistory/conversationHistoryIntent';
import { conversationPriorAuthoredMemoryAction } from './conversationPriorAuthoredMemoryAction';
import {
  admittedMutationAnswerIds,
  composeConversationTerminalConfirm,
  settleConversationMemoryReceipt,
} from './conversationMemoryReceipts';
import { conversationAuthoredMemoryAction } from './conversationAuthoredMemoryAction';
import { conversationHealthSummaryBookmarkAction } from './conversationHealthSummaryBookmarkAction';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { conversationAnswerMemoryAction } from './conversationAnswerMemoryAction';
import { conversationAnswerMemoryProviderOwner } from './conversationAnswerMemoryProviderOwner';
import { conversationHistoryAction } from './conversationHistoryAction';
import { conversationEntryLanes } from './conversationEntryLanes';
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
type PhotoBind = Parameters<typeof bindConversationPhotoExecution>[3];
/** Preserve the existing photo transfer contract while adding local-only actions. */
export function conversationMutationExecution(input: {
  baseExecution: ReturnType<typeof executionOptions>;
  photo: RagConversationObserver['photoInput'];
  photoEvidence: Awaited<ReturnType<typeof prepareConversationPhoto>>;
  selected: PhotoBind['selected'];
  data: PhotoBind['data'];
  registry: PhotoBind['registry'];
  observer?: RagConversationObserver;
  question: string;
  history: FreshConversationHistory;
  remoteAnswerMemory?: boolean;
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
  const localModel =
    selected.provider.id === APPLE_PROVIDER_ID && !selected.remoteProcessing;
  const runId = baseExecution.execution.operationRunId;
  // The shared builder decides the saves offered; each still proves its owner.
  const offer = offerConversationTools(describeConversationToolRequest(input));
  // The new cue binds only its exact current sentence, even if context retains old tools.
  const isolated =
    observer?.inputOrigin === 'composer' &&
    Boolean(currentStatementReminder(question));
  const reportBookmark =
    !isolated &&
    [ids.dailyReport, ids.healthSummary, ids.possibilities].some(offer.offers)
      ? conversationHealthSummaryBookmarkAction(observer, runId)
      : undefined;
  const visitBookmark =
    !isolated && offer.offers(ids.visitQuestions)
      ? conversationVisitQuestionsBookmarkAction(
          observer,
          runId,
          input.visitQuestionsLinkAdmission,
        )
      : undefined;
  const {
    entry,
    untargetedComposerEntry,
    authoredPossibilityFollowup,
    plainAuthoredEntry,
  } = conversationEntryLanes(input.remoteMemory, observer?.inputOrigin);
  const ordinaryModelOwner = observer?.templateProposalOwner;
  const localOwnerReady =
    ordinaryModelOwner?.providerId === selected.provider.id &&
    ordinaryModelOwner.modelId === selected.modelId &&
    ordinaryModelOwner.current();
  const ordinaryMemorySidecar =
    !isolated &&
    !photo &&
    !observer?.protectedLocalInput &&
    !observer?.expectedVoiceSelection &&
    runId &&
    offer.offers(ids.ordinaryMemory) &&
    (!entry || plainAuthoredEntry || authoredPossibilityFollowup) &&
    localOwnerReady
      ? observer?.bindOrdinaryMemorySidecar?.(runId, ordinaryModelOwner)
      : undefined;
  const allowRemoteAnswer =
    !isolated &&
    (input.remoteAnswerMemory ||
      input.remoteMemory === true ||
      plainAuthoredEntry);
  const remoteOwner = allowRemoteAnswer
    ? conversationAnswerMemoryProviderOwner(selected, observer)
    : undefined;
  const authoredOwner =
    remoteOwner ??
    (!isolated && authoredPossibilityFollowup
      ? conversationAnswerMemoryProviderOwner(selected, observer)
      : undefined);
  const standingLane =
    !isolated &&
    observer?.authorizeStandingAuthoredMemory &&
    observer.inputOrigin === 'composer' &&
    !observer.protectedLocalInput &&
    !observer.expectedVoiceSelection &&
    input.remoteMemory !== false &&
    (!entry ||
      plainAuthoredEntry ||
      authoredPossibilityFollowup ||
      (localModel && untargetedComposerEntry && input.standingAuthoredNote));
  const authoredTerminal =
    authoredOwner && runId
      ? { owner: authoredOwner, runId }
      : standingLane && localModel && runId && localOwnerReady
        ? { owner: ordinaryModelOwner, runId }
        : undefined;
  const authoredMemory =
    offer.offers(ids.currentStatement) &&
    (localModel || authoredTerminal) &&
    (!standingLane || authoredTerminal)
      ? conversationAuthoredMemoryAction({
          data,
          observer,
          question,
          terminal: authoredTerminal,
          ...(standingLane
            ? {
                standing: observer.authorizeStandingAuthoredMemory,
                generalStanding: input.standingAuthoredNote,
              }
            : {}),
        })
      : undefined;
  const answerMemory =
    !isolated &&
    offer.offers(ids.answer) &&
    (localModel || (allowRemoteAnswer && remoteOwner))
      ? conversationAnswerMemoryAction({
          data,
          observer,
          terminalRunId: runId,
          remoteOwner,
          onDeviceArchiveEligible: localModel,
          admittedAnswerIds: admittedMutationAnswerIds(history, registry),
        })
      : undefined;
  const priorAuthored =
    // A consumed Daily Report does not change ownership of an existing prior statement.
    !isolated &&
    offer.offers(ids.priorStatement) &&
    observer &&
    runId &&
    (!entry || untargetedComposerEntry || authoredPossibilityFollowup)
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
  const execution = {
    ...baseExecution,
    ...(confirmTerminalLocalAction ? { confirmTerminalLocalAction } : {}),
    actions: offer.select([
      ...(ordinaryMemorySidecar ? [ordinaryMemorySidecar] : []),
      ...(!isolated && !observer?.protectedLocalInput && !priorAuthored
        ? conversationHistoryAction({
            data,
            registry,
            observer,
            question,
            admittedQuestions: history.priorTurns.map(turn => turn.question),
          })
        : []),
      ...(priorAuthored ? [priorAuthored.action] : []),
      ...(authoredMemory ? authoredMemory.actions : []),
      ...(answerMemory ? answerMemory.actions : []),
      ...(reportBookmark ? reportBookmark.actions : []),
      ...(visitBookmark ? visitBookmark.actions : []),
    ]),
  };
  // Photo turns cannot silently use OCR as a user-authored history statement.
  return {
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
    disposeAnswerMemory() {
      answerMemory?.dispose?.();
      authoredMemory?.dispose();
      priorAuthored?.dispose();
    },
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
      });
      // The reserved no-transfer route never proves a local mutation.
      return observer?.protectedLocalInput && receipt === 'not_attempted'
        ? 'authored-not-saved'
        : receipt;
    },
  };
}
