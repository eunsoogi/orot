import type { ConversationRetentionSlot } from './conversationSessionTurns';

/** Give a local session the durable identity it will read and hide. One
 * durable conversation is never owned by two local sessions. */
export function attachConversationRetentionSlot(
  slots: Map<number, ConversationRetentionSlot>,
  id: number,
  durableId: string,
  version: number,
) {
  if (
    slots.has(id) ||
    !durableId ||
    !Number.isSafeInteger(version) ||
    version < 0 ||
    [...slots.values()].some(slot => slot.id === durableId)
  )
    throw new Error('Conversation is unavailable.');
  slots.set(id, {
    id: durableId,
    version,
    hidden: false,
    ready: Promise.resolve(),
    turns: new Set(),
  });
}
