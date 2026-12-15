import { recordConversationToolEvent } from './recordConversationToolEvent';
import { savedPossibilityDisplayStamp } from './savedPossibilityDisplayStamp';
import { materializeConversationAnswer } from './materializeConversationAnswer';
import { captureMessageInstant } from './conversationMessageTimestamp';
import { conversationDailyReportMemoryAdmission } from './conversationDailyReportMemoryAdmission';
import { conversationLocalClarification } from './conversationLocalClarification';
import { createConversationDeliveryRetention } from './conversationDeliveryRetention';
import { createConversationOpeningRetention } from './conversationOpeningRetention';
import { notifyConversationInterruption } from '../replyNotifications/notifyConversationInterruption';
import { completedMemorySource } from './ordinaryConversationCompletionSource';
import type { ConversationTurnRetentionInput } from './conversationTurnRetentionInput';
import type { ConversationArtifact } from '../storage/conversationArtifactCodec';
import type * as Retention from './conversationRetention';
import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';
type Candidate = Retention.ConversationRetentionCandidate;
type Retry = ReturnType<typeof savedPossibilityDisplayStamp> | void;
export function createConversationTurnRetention(
  input: ConversationTurnRetentionInput,
) {
  const opening = createConversationOpeningRetention(input);
  const delivery = createConversationDeliveryRetention();
  let pending: ConversationArtifact | undefined;
  let initialPossibilityWrite = false;
  let requestAdmission:
    | import('../storage/conversationRequestAdmission').ConversationRequestAdmission
    | undefined;
  let finishInitial: (() => void) | undefined;
  let initialSettled: Promise<void> | undefined;
  let preparation: Retention.PrepareConversationRetention | undefined;
  let preparing = false;
  let writing = false;
  let suspended = false;
  let resumeRequested = false;
  let authoredCheckpoint: string | undefined;
  const answerClock: { value?: string } = {};
  const write = async (value: ConversationArtifact, signal?: AbortSignal) => {
    if (writing)
      throw new Error('The conversation output is already being saved.');
    const sanitized = delivery.withoutRevokedDelivery(
      opening.withoutRevokedOpening(value),
    );
    if (pending === value) pending = sanitized;
    value = sanitized;
    writing = true;
    try {
      await input.storage.append(value, signal, input.sessionVersion ?? 0);
      if (pending === value) pending = undefined;
      return savedPossibilityDisplayStamp(value);
    } catch (error) {
      if (
        (error instanceof RetainedSourceInvalidError ||
          (signal?.aborted && !suspended)) &&
        pending === value
      )
        pending = undefined;
      throw error;
    } finally {
      writing = false;
      if (resumeRequested) suspended = false;
    }
  };
  const materialize = (candidate: Candidate) => {
    const metadata = delivery.deliveryMetadata();
    const { delivery: receipt } = metadata;
    answerClock.value ??= captureMessageInstant('answer', receipt?.submittedAt);
    return materializeConversationAnswer(
      candidate,
      input,
      answerClock.value,
      opening.openingMetadata(),
      metadata,
    );
  };
  return {
    ...conversationDailyReportMemoryAdmission(input),
    retainOpening: opening.retainOpening,
    persistReviewedOpening: opening.persistReviewedOpening,
    ...conversationLocalClarification(input, opening, delivery, answerClock),
    retainDelivery: delivery.retainDelivery,
    discardOpening() {
      opening.discardOpening();
      delivery.discardDelivery();
    },
    ...{ toolMessageId: input.turnId, requestCreatedAt: input.createdAt },
    answerCreatedAt: () => answerClock.value,
    ordinaryMemorySource: () =>
      completedMemorySource(input, authoredCheckpoint),
    ...(input.storage.openWorkflowContinuation
      ? { openWorkflowContinuation: input.storage.openWorkflowContinuation }
      : {}),
    async startRequest(
      question: string,
      signal: AbortSignal,
      submittedInput?: import('./conversationSubmittedInput').ConversationSubmittedInput,
    ) {
      if (input.restored)
        throw new Error('An adopted request must not be resubmitted.');
      if (
        !input.storage.startRequest ||
        !input.storage.interruptRequest ||
        signal.aborted
      )
        throw new Error('Conversation request storage is unavailable.');
      await input.storage.startRequest({
        id: input.turnId,
        sessionId: input.sessionId,
        sessionVersion: input.sessionVersion ?? 0,
        question,
        createdAt: input.createdAt,
        ...(submittedInput ? { submittedInput } : {}),
        onCommittedAdmission: receipt => {
          if (!signal.aborted) requestAdmission = receipt;
        },
      });
      if (signal.aborted) {
        throw new Error('The conversation request was cancelled.');
      }
      authoredCheckpoint = submittedInput ? undefined : question;
    },
    async interruptRequest(
      status: 'cancelled' | 'interrupted',
      reason?: import('./conversationExecutionLease').ConversationRecoveryReason,
    ) {
      if (!input.storage.interruptRequest)
        throw new Error('Conversation request storage is unavailable.');
      await input.storage.interruptRequest(
        input.turnId,
        input.sessionId,
        input.sessionVersion ?? 0,
        status,
        reason,
      );
      if (
        status === 'interrupted' &&
        reason !== 'user-stopped' &&
        input.storage.listInterruptedRequests
      )
        await notifyConversationInterruption(
          { listInterruptedRequests: input.storage.listInterruptedRequests },
          {
            requestId: input.turnId,
            sessionId: input.sessionId,
            sessionVersion: input.sessionVersion ?? 0,
          },
        ).catch(() => {}); // Notification delivery cannot turn a saved checkpoint into a failed write.
    },
    recordToolEvent: (
      event: import('@orot/agent-runtime').ConversationToolEvent,
    ) => recordConversationToolEvent(input, event),
    async save(candidate: Candidate, signal: AbortSignal) {
      if (pending || preparation)
        throw new Error('A previous save is still awaiting retry.');
      if (signal.aborted)
        throw new Error('The conversation output was cancelled.');
      pending = materialize(candidate);
      initialPossibilityWrite = true;
      initialSettled = new Promise(resolve => {
        finishInitial = resolve;
      });
      try {
        await write(pending, signal);
      } finally {
        initialPossibilityWrite = false;
        finishInitial?.();
        finishInitial = undefined;
      }
    },
    /** Capture identity, not retry authority. */
    captureInitialPossibilityWriteForHide() {
      const value = pending;
      if (
        !input.hideStorage ||
        !requestAdmission ||
        !initialSettled ||
        !initialPossibilityWrite ||
        !writing ||
        suspended ||
        !value ||
        value.status !== 'complete' ||
        value.id !== input.turnId ||
        value.sessionId !== input.sessionId ||
        value.entryIntent !== 'possibilities' ||
        !(value.possibilityOriginal || value.possibilityOverviewOriginal)
      )
        return;
      return Object.freeze({
        requestId: input.turnId,
        admission: requestAdmission,
        settled: initialSettled,
        storage: input.hideStorage,
        sessionId: input.sessionId,
        version: input.sessionVersion ?? 0,
        createdAt: value.createdAt,
        answerCreatedAt: value.answerCreatedAt,
        /** Only a rolled-back original can still be pending. A durable commit
         * or permanent retirement drops the exact retained object. */
        isExactPending: () => pending === value,
      });
    },
    defer(prepare: Retention.PrepareConversationRetention) {
      answerClock.value ??= new Date().toISOString();
      if (!pending && !preparation) preparation = prepare;
    },
    canRetry: () => Boolean(pending || preparation) && !writing && !preparing,
    hasPending: () => Boolean(pending || preparation),
    suspend() {
      suspended = true;
      resumeRequested = false;
    },
    resume() {
      resumeRequested = true;
      if (!writing && !preparing) suspended = false;
    },
    async retry(signal?: AbortSignal): Promise<Retry> {
      if (suspended) throw new Error('The conversation is being removed.');
      if (preparation) {
        if (preparing || writing)
          throw new Error('The conversation output is already being saved.');
        const current = preparation;
        preparing = true;
        try {
          const candidate = await current(
            signal ?? new AbortController().signal,
          );
          if (preparation !== current || suspended || signal?.aborted)
            throw new Error('The conversation output was cancelled.');
          pending = materialize(candidate);
          preparation = undefined;
        } catch (error) {
          if (
            error instanceof RetainedSourceInvalidError &&
            preparation === current
          )
            preparation = undefined;
          throw error;
        } finally {
          preparing = false;
          if (resumeRequested) suspended = false;
        }
      }
      if (!pending)
        throw new Error('No conversation output is awaiting retry.');
      return write(pending, signal);
    },
    discardRetry() {
      pending = undefined;
      preparation = undefined;
    },
  };
}
