import { currentStatementReminder } from '../../manualHistory/conversationHistoryIntent';
import { conversationPriorAuthoredMemoryAction } from './conversationPriorAuthoredMemoryAction';
import { settleConversationMemoryReceipt } from './conversationMemoryReceipts';
import { conversationAuthoredMemoryAction } from './conversationAuthoredMemoryAction';
import { conversationHealthSummaryBookmarkAction } from './conversationHealthSummaryBookmarkAction';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { conversationAnswerMemoryAction } from './conversationAnswerMemoryAction';
import { conversationAnswerMemoryProviderOwner } from './conversationAnswerMemoryProviderOwner';
import { conversationHistoryAction } from './conversationHistoryAction';
import {
  bindConversationPhotoExecution,
  prepareConversationPhoto,
} from './conversationPhotoService';
import type { executionOptions } from './featureServiceExecution';
import type { ConversationEntryContext } from './conversationIntent';
import type { FreshConversationHistory } from './freshConversationDialogue';
import type { RagConversationObserver } from '../../ragConversation/service';
/** Preserve the existing photo transfer contract while adding local-only actions. */
export function conversationMutationExecution(input: {
  baseExecution: ReturnType<typeof executionOptions>;
  photo: RagConversationObserver['photoInput'];
  photoEvidence: Awaited<ReturnType<typeof prepareConversationPhoto>>;
  selected: Parameters<typeof bindConversationPhotoExecution>[3]['selected'];
  data: Parameters<typeof bindConversationPhotoExecution>[3]['data'];
  registry: Parameters<typeof bindConversationPhotoExecution>[3]['registry'];
  observer?: RagConversationObserver;
  question: string;
  history: FreshConversationHistory;
  remoteAnswerMemory?: boolean;
  standingAuthoredNote?: boolean;
  remoteMemory?: boolean | ConversationEntryContext;
}) {
  const {
    baseExecution,
    photo,
    photoEvidence,
    selected,
    data,
    registry,
    observer,
    question,
    history,
  } = input;
  const admittedQuestions = history.priorTurns.map(turn => turn.question);
  const localModel =
    selected.provider.id === APPLE_PROVIDER_ID && !selected.remoteProcessing;
  const runId = baseExecution.execution.operationRunId;
  // The new cue binds only its exact current sentence, even if context retains old tools.
  const isolated =
    observer?.inputOrigin === 'composer' &&
    Boolean(currentStatementReminder(question));
  const reportBookmark =
    !isolated &&
    localModel &&
    conversationHealthSummaryBookmarkAction(observer, runId);
  const entry =
    typeof input.remoteMemory === 'object' ? input.remoteMemory : undefined;
  const unboundEntry =
    entry &&
    !entry.appointmentId &&
    !entry.dailyReport &&
    !entry.directDailyReportRequest &&
    !entry.typedPossibilityReport;
  const untargetedComposerEntry =
    unboundEntry && entry.intent === 'conversation';
  const authoredPossibilityFollowup =
    unboundEntry &&
    entry.intent === 'possibilities' &&
    !entry.reportRequest &&
    observer?.inputOrigin === 'composer';
  const plainAuthoredEntry = untargetedComposerEntry && !entry.reportRequest;
  const ordinaryModelOwner = observer?.templateProposalOwner;
  const ordinaryMemorySidecar =
    !isolated &&
    !photo &&
    !observer?.selectedRecordingTranscript &&
    !observer?.protectedLocalInput &&
    !observer?.expectedVoiceSelection &&
    runId &&
    observer?.inputOrigin === 'composer' &&
    (!entry || plainAuthoredEntry || authoredPossibilityFollowup) &&
    selected.provider.capabilities.toolCalling &&
    ordinaryModelOwner?.providerId === selected.provider.id &&
    ordinaryModelOwner.modelId === selected.modelId &&
    ordinaryModelOwner.current()
      ? observer.bindOrdinaryMemorySidecar?.(runId, ordinaryModelOwner)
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
  const terminal =
    authoredOwner && runId ? { owner: authoredOwner, runId } : undefined;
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
  const ownedLocalTerminal =
    standingLane &&
    localModel &&
    runId &&
    ordinaryModelOwner?.providerId === selected.provider.id &&
    ordinaryModelOwner.modelId === selected.modelId &&
    ordinaryModelOwner.current()
      ? { owner: ordinaryModelOwner, runId }
      : undefined;
  const authoredTerminal = terminal ?? ownedLocalTerminal;
  const authoredMemory =
    (localModel || authoredTerminal) &&
    (!standingLane || authoredTerminal) &&
    conversationAuthoredMemoryAction({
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
    });
  const answerMemory =
    !isolated &&
    (localModel || (allowRemoteAnswer && remoteOwner)) &&
    conversationAnswerMemoryAction({
      data,
      observer,
      terminalRunId: baseExecution.execution.operationRunId,
      remoteOwner,
      onDeviceArchiveEligible: localModel,
      admittedAnswerIds: new Set([
        ...(history.historicalDialogueParents ?? []).map(turn => turn.id),
        ...history.references.flatMap(reference => {
          const original = registry.resolve(reference);
          return original?.sourceKind === 'generated_artifact'
            ? [original.sourceId]
            : [];
        }),
      ]),
    });
  const priorAuthored =
    // A consumed Daily Report does not change ownership of an existing prior statement.
    !isolated &&
    localModel &&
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
  const confirmAuthored = authoredMemory && authoredMemory.confirmTerminal;
  const confirmAnswer = answerMemory ? answerMemory.confirmTerminal : undefined;
  const confirmReport = reportBookmark
    ? reportBookmark.confirmTerminal
    : undefined;
  type TerminalOffer = Parameters<
    NonNullable<
      ReturnType<typeof conversationAuthoredMemoryAction>['confirmTerminal']
    >
  >[0];
  const execution = {
    ...baseExecution,
    ...(confirmAuthored || confirmAnswer || priorAuthored || confirmReport
      ? {
          confirmTerminalLocalAction: async (offer: TerminalOffer) =>
            offer.toolId === 'remember-current-user-statement'
              ? confirmAuthored?.(offer)
              : offer.toolId === priorAuthored?.action.id
                ? priorAuthored.confirmTerminal(offer)
                : offer.toolId === 'remember-daily-report' ||
                    offer.toolId === 'remember-health-summary' ||
                    offer.toolId === 'remember-possibilities-report'
                  ? confirmReport?.(offer)
                  : confirmAnswer?.(offer),
        }
      : {}),
    actions: [
      ...(ordinaryMemorySidecar ? [ordinaryMemorySidecar] : []),
      ...(!isolated && !observer?.protectedLocalInput && !priorAuthored
        ? conversationHistoryAction({
            data,
            registry,
            observer,
            question,
            admittedQuestions,
          })
        : []),
      ...(priorAuthored ? [priorAuthored.action] : []),
      ...(authoredMemory ? authoredMemory.actions : []),
      ...(answerMemory ? answerMemory.actions : []),
      ...(reportBookmark ? reportBookmark.actions : []),
    ],
  };
  // Photo turns cannot silently use OCR as a user-authored history statement.
  return {
    execution: photo
      ? bindConversationPhotoExecution(baseExecution, photo, photoEvidence!, {
          selected,
          data,
          registry,
          sessionVersion: observer!.retentionSession!.version,
        })
      : execution,
    disposeAnswerMemory() {
      if (answerMemory) answerMemory.dispose?.();
      if (authoredMemory) authoredMemory.dispose();
      if (priorAuthored) priorAuthored.dispose();
    },
    memorySaved() {
      const receipt = settleConversationMemoryReceipt({
        authored:
          priorAuthored && priorAuthored.receipt() !== 'not_attempted'
            ? priorAuthored.receipt()
            : authoredMemory
              ? authoredMemory.receipt()
              : undefined,
        priorAnswer: answerMemory ? answerMemory.receipt() : undefined,
        reportCommitted: Boolean(reportBookmark && reportBookmark.committed()),
      });
      // The old no-transfer boundary remains. A model answer on that
      // explicitly reserved route is not proof of a local mutation.
      return observer?.protectedLocalInput && receipt === 'not_attempted'
        ? 'authored-not-saved'
        : receipt;
    },
  };
}
