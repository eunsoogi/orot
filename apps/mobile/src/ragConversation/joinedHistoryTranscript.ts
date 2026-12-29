import type { DisplayMessage } from './conversationDisplayMessage';
import { withoutContinuedInPlace } from './continuedInPlace';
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
/** The divider directly above the first live turn of a new session. */
export const startsLiveTurns = (message: DisplayMessage) =>
  message.id === LIVE_START_ID;

/** The live turns are the first ones of their session: every stored entry
 * above them belongs to an earlier one. */
function liveTurnsBegin(items: readonly JoinedHistoryItem[]) {
  for (const { entry } of [...items].reverse()) {
    if (entry.kind !== 'unreadable')
      return entry.earlier || entry.pastSession === true;
    if (entry.begins) return false;
  }
  return false;
}

/** Draw every loaded entry in its stored order, above the live turns. Earlier
 * turns use the drawing of saved turns and name the conversation that owns
 * them; nothing here enters the session's messages or a model request. */
export function joinedHistoryTranscript(
  items: readonly JoinedHistoryItem[],
  messages: readonly DisplayMessage[],
): readonly DisplayMessage[] {
  // A continued question is drawn by its own row.
  const live = withoutContinuedInPlace(messages);
  const history: DisplayMessage[] = [];
  for (const { entry, markId, questionId, answerId, request } of items) {
    // The first loaded entry has nothing above it to be divided from.
    if (entry.begins && history.length)
      history.push(
        markMessage(markId, {
          kind: 'session-start',
          ...(entry.begins === 'session' ? { words: true } : {}),
          ...(entry.kind !== 'unreadable'
            ? { sessionId: entry.conversation.id }
            : {}),
        }),
      );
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
    const rows = drawn.slice(0, drawn.length - live.length);
    for (const message of rows)
      history.push({
        ...message,
        ...(earlier ? { earlierConversation: conversation } : {}),
        // An app that ended says nothing under the question itself.
        ...(request && message === rows.at(-1)
          ? { earlierRequest: request }
          : {}),
      });
  }
  if (live.length && liveTurnsBegin(items))
    history.push(
      markMessage(LIVE_START_ID, { kind: 'session-start', words: true }),
    );
  return [...history, ...live];
}
