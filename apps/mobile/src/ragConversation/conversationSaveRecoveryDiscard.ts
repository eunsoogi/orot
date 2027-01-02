import type { createConversationTurnRetention } from './conversationTurnRetention';
import type { ConversationSession } from './conversationSessionTypes';

type Turn = ReturnType<typeof createConversationTurnRetention>;

/** Drops one pending save-recovery turn after its owning appointment disappeared. */
export function discardSaveRecoveryTurn(input: {
  id: number;
  toolMessageId: string;
  pending: Map<number, Turn[]>;
  observed: Map<number, Set<Turn>>;
  find: (id: number) => ConversationSession | undefined;
  update: (id: number, change: Partial<ConversationSession>) => void;
}) {
  const turns = input.pending.get(input.id);
  if (turns) {
    const remaining = turns.filter(
      turn => turn.toolMessageId !== input.toolMessageId,
    );
    for (const turn of turns)
      if (turn.toolMessageId === input.toolMessageId) turn.discardRetry();
    if (remaining.length) input.pending.set(input.id, remaining);
    else input.pending.delete(input.id);
    const session = input.find(input.id);
    input.update(input.id, {
      unsavedCount: remaining.length,
      ...(session?.errorKind === 'save' && !remaining.length
        ? { error: '' }
        : {}),
    });
  }
  const seen = input.observed.get(input.id);
  if (!seen) return;
  for (const turn of seen) {
    if (turn.toolMessageId === input.toolMessageId) {
      turn.discardRetry();
      seen.delete(turn);
    }
  }
}
