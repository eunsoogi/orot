import type { DisplayMessage } from './conversationDisplayMessage';

/** Display-only archive rows carry the durable turn in their timeline identity.
 * Keep that identity local to reading geometry, outside tool and action lookups. */
export function conversationReadingTurnId(message: DisplayMessage | undefined) {
  // The saved reading position belongs to the current conversation only.
  if (message?.earlierConversation) return undefined;
  return (
    message?.toolMessageId ??
    message?.retainedTurnId ??
    (message?.savedHistoryDisplayOnly
      ? message.voiceTimelineOrder?.id
      : undefined)
  );
}

/** The stored answer, request or card that a notification can open here. */
export function conversationFocusTurnId(message: DisplayMessage) {
  if (message.role !== 'assistant') return undefined;
  if (message.timelineMark)
    return message.timelineMark.kind === 'card'
      ? message.timelineMark.card.id
      : undefined;
  return (
    message.retainedTurnId ??
    message.toolMessageId ??
    (message.savedHistoryDisplayOnly
      ? message.voiceTimelineOrder?.id
      : undefined)
  );
}

/** Older pages of the current conversation remain. Once a row of an earlier one
 * is loaded, no older page can hold a position that was saved in this one. */
export const currentConversationHasMore = (input: {
  readonly messages: readonly DisplayMessage[];
  readonly hasMore?: boolean;
}) =>
  input.hasMore && !input.messages.some(message => message.earlierConversation);

/** A user row belongs to the following answer's durable turn, never its transient display id. */
export function conversationReadingKey(
  messages: readonly DisplayMessage[],
  index: number,
) {
  const row = messages[index];
  const answer = row?.role === 'user' ? messages[index + 1] : row;
  const turnId = conversationReadingTurnId(answer);
  return row && answer?.role === 'assistant' && turnId
    ? { turnId, role: row.role }
    : undefined;
}

export function conversationReadingAnchorIndex(
  messages: readonly DisplayMessage[],
  target: { readonly turnId: string; readonly role: 'user' | 'assistant' },
) {
  return messages.findIndex((_, index) => {
    const key = conversationReadingKey(messages, index);
    return key?.turnId === target.turnId && key.role === target.role;
  });
}
