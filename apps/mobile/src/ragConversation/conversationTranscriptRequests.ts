import type { ConversationHistoryProps } from './ConversationHistoryProps';
import type { DisplayMessage } from './conversationDisplayMessage';
import { conversationFocusTurnId } from './conversationReadingAnchor';

/** The requests whose answers and call markers are on this screen. */
export const shownRequestIds = (
  messages: readonly DisplayMessage[],
  cards: ConversationHistoryProps['voiceEndCards'],
) => [
  ...messages.flatMap(message => conversationFocusTurnId(message) ?? []),
  ...(cards?.map(card => card.id) ?? []),
];

/** Whether the screen was opened at this row: at an answer, or at the message of
 * the person, which is the row above the answer that has its ID. */
export function isFocusedMessage(
  messages: readonly DisplayMessage[],
  position: number,
  focus: ConversationHistoryProps['replyFocus'],
): boolean {
  if (!focus) return false;
  const holds = (row: DisplayMessage | undefined) =>
    row !== undefined && conversationFocusTurnId(row) === focus.messageId;
  const message = messages[position]!;
  if (!focus.question) return holds(message);
  if (message.role === 'user') return holds(messages[position + 1]);
  return holds(message) && messages[position - 1]?.role !== 'user';
}
