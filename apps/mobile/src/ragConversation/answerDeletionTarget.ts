import type { DisplayMessage } from './conversationDisplayMessage';
import type { SingleAnswerDeletionTarget } from '../storage/singleAnswerDeletion';

/**
 * Derive a verifiable single-answer deletion target for a completed assistant
 * turn in the current or earlier conversation (both live and restored rows).
 * Returns undefined for streaming, incomplete, failed, opening-only, or
 * non-committed rows so unsafe rows never offer delete.
 */
export function answerDeletionTargetForMessage(
  message: DisplayMessage,
  currentDurableSessionId?: string | null,
): SingleAnswerDeletionTarget | undefined {
  if (
    message.role !== 'assistant' ||
    message.streaming ||
    message.incomplete ||
    message.failed ||
    message.timelineMark ||
    message.localClarification ||
    message.historyUnavailable ||
    Boolean(message.activity)
  )
    return undefined;
  if (
    message.savedHistoryDisplayOnly &&
    !message.content &&
    !message.directPhotoReply &&
    !message.healthSummary &&
    !message.healthPattern &&
    !message.dailyReport &&
    !message.visitQuestions &&
    !message.committedPossibilityOriginal
  )
    return undefined;

  const sessionId =
    message.earlierConversation?.id ?? currentDurableSessionId ?? undefined;
  const id =
    message.retainedTurnId ??
    message.toolMessageId ??
    message.archivedDirectPhotoId ??
    message.directPhotoTurnId ??
    (message.savedHistoryDisplayOnly
      ? message.voiceTimelineOrder?.id
      : undefined);
  const createdAt = message.voiceTimelineOrder?.createdAt;
  const answerCreatedAt = message.answerCreatedAt;
  if (!sessionId || !id || (!createdAt && !answerCreatedAt)) return undefined;
  return {
    id,
    sessionId,
    ...(createdAt ? { createdAt } : {}),
    ...(answerCreatedAt ? { answerCreatedAt } : {}),
    ...(message.directPhotoReply ? { directPhoto: true } : {}),
  };
}

/** Build an ended-call deletion target when the card belongs to a known session. */
export function voiceCallDeletionTargetForCard(
  card: { readonly id: string; readonly createdAt?: string },
  sessionId?: string | null,
) {
  return sessionId
    ? { id: card.id, sessionId, createdAt: card.createdAt }
    : undefined;
}
