import type { ConversationTurnRetentionInput } from './conversationTurnRetentionInput';
import type { ReviewedOpening } from '../storage/conversationReviewedOpeningStorage';

/** Reviewed opening prose is optional display metadata, never answer/history evidence. */
export function createConversationOpeningRetention(
  input?: ConversationTurnRetentionInput,
) {
  let opening: { callId: string; text: string } | undefined;
  const save = !input?.restored && input?.storage.writeReviewedOpening;
  return {
    persistReviewedOpening:
      save && input
        ? (
            candidate: ReviewedOpening,
            signal: AbortSignal,
            current: () => boolean,
          ) =>
            save({
              id: input.turnId,
              sessionId: input.sessionId,
              version: input.sessionVersion ?? 0,
              createdAt: input.createdAt,
              opening: candidate,
              current,
              signal,
            })
        : undefined,
    retainOpening(value: { callId: string; text: string }) {
      if (
        value.callId &&
        value.callId.length <= 200 &&
        value.text.trim() &&
        value.text.length <= 300
      )
        opening ??= { callId: value.callId, text: value.text };
    },
    openingMetadata: () => (opening ? { initialResponse: opening } : {}),
  };
}
