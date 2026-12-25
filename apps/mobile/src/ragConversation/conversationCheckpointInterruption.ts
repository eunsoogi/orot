/** A durable graph checkpoint is a deliberate pause, not proof of an iOS expiration. */
export type ConversationCheckpointPauseReason =
  'background-paused' | 'decision-required';

export function conversationCheckpointPauseReason(
  awaitingAuthorization: string | null | undefined,
): ConversationCheckpointPauseReason {
  return awaitingAuthorization ? 'decision-required' : 'background-paused';
}

/** Historic real/ambiguous expirations and an app that ended keep eligibility
 * and still need a protected, independently revalidated checkpoint to offer
 * Continue. An app can end right after its checkpoint was stored. */
export function mayHaveConversationCheckpoint(reason: string | undefined) {
  return (
    reason === 'background-paused' ||
    reason === 'decision-required' ||
    reason === 'expired' ||
    reason === 'process-interrupted'
  );
}
