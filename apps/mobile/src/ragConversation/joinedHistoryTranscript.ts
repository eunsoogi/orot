import type { DisplayMessage } from './conversationDisplayMessage';
import { savedHistoryTranscript } from './conversationSavedHistoryDisplay';
import type { JoinedHistoryItem, TimelineMark } from './joinedHistoryDisplay';

const markMessage = (
  id: number,
  timelineMark: TimelineMark,
): DisplayMessage => ({
  id,
  role: 'assistant',
  content: '',
  restoredHistory: true,
  timelineMark,
});

/** The loader numbers its rows from -1 down and never reaches this id. */
const LIVE_START_ID = Number.MIN_SAFE_INTEGER;
/** The divider directly above the first live turn of a new conversation. */
export const startsLiveTurns = (message: DisplayMessage) =>
  message.id === LIVE_START_ID;

/** The live turns are the first ones of their conversation: every stored entry
 * above them belongs to an earlier one. */
function liveTurnsBegin(items: readonly JoinedHistoryItem[]) {
  for (const { entry } of [...items].reverse()) {
    if (entry.kind !== 'unreadable') return entry.earlier;
    if (entry.begins) return false;
  }
  return false;
}

/** Draw every loaded entry in its stored order, above the live turns. Earlier
 * turns use the drawing of saved turns and name the conversation that owns
 * them; nothing here enters the session's messages or a model request. */
export function joinedHistoryTranscript(
  items: readonly JoinedHistoryItem[],
  live: readonly DisplayMessage[],
): readonly DisplayMessage[] {
  const history: DisplayMessage[] = [];
  for (const { entry, markId, questionId, answerId, request } of items) {
    // The first loaded entry has nothing above it to be divided from.
    if (entry.begins && history.length)
      history.push(markMessage(markId, { kind: 'session-start' }));
    if (entry.kind === 'unreadable') {
      history.push(markMessage(answerId, { kind: 'unreadable' }));
      continue;
    }
    const { conversation, earlier } = entry;
    if (entry.kind === 'card') {
      // A card of the current session keeps its place beside the live turns.
      if (earlier)
        history.push(
          markMessage(answerId, {
            kind: 'card',
            card: entry.card,
            conversation,
          }),
        );
      continue;
    }
    const drawn = savedHistoryTranscript(
      [{ row: entry.row, questionId, answerId }],
      live,
    );
    for (const message of drawn.slice(0, drawn.length - live.length))
      history.push(
        earlier
          ? {
              ...message,
              earlierConversation: conversation,
              ...(request && message.role === 'assistant'
                ? { earlierRequest: request }
                : {}),
            }
          : message,
      );
  }
  if (live.length && liveTurnsBegin(items))
    history.push(markMessage(LIVE_START_ID, { kind: 'session-start' }));
  return [...history, ...live];
}
