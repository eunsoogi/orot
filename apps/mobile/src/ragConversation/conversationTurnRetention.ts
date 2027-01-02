import { recordConversationToolEvent } from './recordConversationToolEvent';
import { savedPossibilityDisplayStamp } from './savedPossibilityDisplayStamp';
import { materializeConversationAnswer } from './materializeConversationAnswer';
import { captureMessageInstant } from './conversationMessageTimestamp';
import { conversationDailyReportMemoryAdmission } from './conversationDailyReportMemoryAdmission';
import { conversationLocalClarification } from './conversationLocalClarification';
import { createConversationDeliveryRetention } from './conversationDeliveryRetention';
import { createConversationOpeningRetention } from './conversationOpeningRetention';
import { createConversationStoredTypedCheckpoint } from './conversationStoredTypedCheckpoint';
import type { ConversationTurnRetentionInput } from './conversationTurnRetentionInput';
import type { ConversationArtifact } from '../storage/conversationArtifactCodec';
import type * as Retention from './conversationRetention';
import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';
import { createScopedTurnRetention } from './scopedTurnRetention';
type Candidate = Retention.ConversationRetentionCandidate;
type Retry = ReturnType<typeof savedPossibilityDisplayStamp> | void;
export function createConversationTurnRetention(
  input: ConversationTurnRetentionInput,
) {
  const opening = createConversationOpeningRetention(input);
  const delivery = createConversationDeliveryRetention();
  let pending: ConversationArtifact | undefined;
  let initialPossibilityWrite = false;
  const checkpoint = createConversationStoredTypedCheckpoint(input);
  let finishInitial: (() => void) | undefined;
  let initialSettled: Promise<void> | undefined;
  let preparation: Retention.PrepareConversationRetention | undefined;
  let preparing = false;
  let writing = false;
  let suspended = false;
  let resumeRequested = false;
  const answerClock: { value?: string } = {};
  // Proposed changes are never stored with the answer, only carried out after it.
  let proposal: Pick<Candidate, 'changes' | 'keptMemory'> | undefined;
  const scoped = createScopedTurnRetention(input.sessionVersion ?? 0);
  const write = async (
    value: ConversationArtifact,
    signal?: AbortSignal,
    mediaCurrent?: () => boolean,
  ) => {
    if (writing)
      throw new Error('The conversation output is already being saved.');
    const sanitized = delivery.withoutRevokedDelivery(
      opening.withoutRevokedOpening(value),
    );
    const original = value;
    if (pending === value) pending = sanitized;
    value = sanitized;
    writing = true;
    try {
      scoped.carry(original, value);
      await input.storage.append(
        value,
        signal,
        input.sessionVersion ?? 0,
        ...(mediaCurrent ? ([mediaCurrent] as const) : []),
      );
      if (pending === value) pending = undefined;
      const { changes, keptMemory } = proposal ?? {};
      proposal = undefined;
      if ((changes || keptMemory !== undefined) && value.question)
        input
          .onAnswerStored?.(
            {
              requestId: value.id,
              sessionId: value.sessionId,
              question: value.question,
            },
            changes ?? [],
            keptMemory,
          )
          .catch(() => undefined);
      return savedPossibilityDisplayStamp(value);
    } catch (error) {
      if (
        (mediaCurrent ||
          error instanceof RetainedSourceInvalidError ||
          (signal?.aborted && !suspended)) &&
        pending === value
      )
        pending = undefined;
      throw error;
    } finally {
      writing = false;
      if (resumeRequested) suspended = false;
      if (!pending && !preparation) await scoped.release();
    }
  };
  const materialize = (candidate: Candidate) => {
    const metadata = delivery.deliveryMetadata();
    const { delivery: receipt } = metadata;
    answerClock.value ??= captureMessageInstant('answer', receipt?.submittedAt);
    proposal = candidate;
    return materializeConversationAnswer(
      candidate,
      input,
      answerClock.value,
      // Null: the save failed, and an opening may have announced it.
      candidate.keptMemory === null ? {} : opening.openingMetadata(),
      metadata,
    );
  };
  return {
    ...conversationDailyReportMemoryAdmission(input),
    beginScopedToolActivity: scoped.beginActivity,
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
    ...(input.storage.openWorkflowContinuation
      ? { openWorkflowContinuation: input.storage.openWorkflowContinuation }
      : {}),
    ...checkpoint.ports,
    markReturnedTypedRequest: checkpoint.markReturned,
    retireReturnedTypedRequest: checkpoint.retire,
    recordToolEvent: (
      event: import('@orot/agent-runtime').ConversationToolEvent,
    ) => recordConversationToolEvent(input, event),
    /** Write the failed save line when an interrupted turn cannot append its reply. */
    recordFailedMemorySave(question: string) {
      return input.onAnswerStored?.(
        { requestId: input.turnId, sessionId: input.sessionId, question },
        [],
        null,
      );
    },
    async save(candidate: Candidate, signal: AbortSignal) {
      if (pending || preparation)
        throw new Error('A previous save is still awaiting retry.');
      if (signal.aborted)
        throw new Error('The conversation output was cancelled.');
      const value = materialize(candidate);
      scoped.adoptCandidate(candidate, value);
      pending = value;
      initialPossibilityWrite = true;
      initialSettled = new Promise(resolve => {
        finishInitial = resolve;
      });
      try {
        await write(pending, signal, candidate.mediaCurrent);
      } finally {
        initialPossibilityWrite = false;
        finishInitial?.();
        finishInitial = undefined;
      }
    },
    /** Capture identity, not retry authority. */
    captureInitialPossibilityWriteForHide() {
      const requestAdmission = checkpoint.requestAdmission();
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
      if (!pending && !preparation && scoped.adoptPreparation(prepare))
        preparation = prepare;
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
          const value = materialize(candidate);
          scoped.adoptCandidate(candidate, value);
          pending = value;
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
          if (!pending && !preparation) await scoped.release();
        }
      }
      if (!pending)
        throw new Error('No conversation output is awaiting retry.');
      return write(pending, signal);
    },
    discardRetry() {
      pending = undefined;
      preparation = undefined;
      scoped.release();
    },
  };
}
