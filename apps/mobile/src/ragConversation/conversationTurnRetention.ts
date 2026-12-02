import { savedPossibilityDisplayStamp } from './savedPossibilityDisplayStamp';
import { materializeConversationAnswer } from './materializeConversationAnswer';
import { captureMessageInstant } from './conversationMessageTimestamp';
import { conversationDailyReportMemoryAdmission } from './conversationDailyReportMemoryAdmission';
import { observeToolRetention } from './conversationToolRetentionDiagnostic';
import { conversationLocalClarification } from './conversationLocalClarification';
import { createConversationDeliveryRetention } from './conversationDeliveryRetention';
import { createConversationOpeningRetention } from './conversationOpeningRetention';
import { notifyConversationInterruption } from '../replyNotifications/notifyConversationInterruption';
import { completedMemorySource } from './ordinaryConversationMemoryTask';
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
    // A settled failed write may drop revoked display metadata; never mutate an in-flight commit.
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
      // Cancellation is not a retryable failed write; successful commit resolves instead.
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
    // Capture once when an accepted answer enters retention, including save retries.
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
    /** The protected checkpoint must commit before any provider transmission starts. */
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
      });
      if (signal.aborted) {
        // The lifetime owner fences the committed checkpoint with the chosen stop reason.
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
    async recordToolEvent(
      event: import('@orot/agent-runtime').ConversationToolEvent,
    ) {
      if (!input.storage.appendToolEvent)
        return observeToolRetention('tool_event_adapter', async () => {
          throw new Error('Tool event storage is unavailable.');
        });
      let captured;
      const discard = () =>
        observeToolRetention('tool_event_discard', async () => {
          await input.storage.discardToolEvent?.({
            sessionId: input.sessionId,
            messageId: input.turnId,
            sessionVersion: input.sessionVersion ?? 0,
            operationRunId: event.operationRunId,
            callId: event.callId,
          });
        });
      try {
        captured = await observeToolRetention('tool_event_capture', async () =>
          input.captureToolSources
            ? input.captureToolSources(event, input.sessionId)
            : { event, dependencies: [] },
        );
      } catch (error) {
        // Drop the incomplete record rather than misreporting the real tool outcome.
        await discard();
        throw error;
      }
      try {
        await observeToolRetention('tool_event_write', () =>
          input.storage.appendToolEvent!({
            sessionId: input.sessionId,
            messageId: input.turnId,
            createdAt: input.createdAt,
            sessionVersion: input.sessionVersion ?? 0,
            ...captured,
          }),
        );
        if (input.onToolEventStored)
          await observeToolRetention('tool_event_bind', () =>
            input.onToolEventStored!(captured.event, input.sessionId),
          );
      } catch (error) {
        if (error instanceof RetainedSourceInvalidError) await discard();
        throw error;
      }
    },
    async save(candidate: Candidate, signal: AbortSignal) {
      if (pending || preparation)
        throw new Error('A previous save is still awaiting retry.');
      if (signal.aborted)
        throw new Error('The conversation output was cancelled.');
      pending = materialize(candidate);
      await write(pending, signal);
    },
    defer(prepare: Retention.PrepareConversationRetention) {
      // A delayed source retry must retain the first accepted answer time.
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
