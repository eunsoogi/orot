import type { DisplayMessage } from './conversationDisplayMessage';

/** Display-only archive rows carry the durable turn in their timeline identity.
 * Keep that identity local to reading geometry, outside tool and action lookups. */
export function conversationReadingTurnId(message: DisplayMessage | undefined) {
  return (
    message?.toolMessageId ??
    message?.retainedTurnId ??
    (message?.savedHistoryDisplayOnly
      ? message.voiceTimelineOrder?.id
      : undefined)
  );
}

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
