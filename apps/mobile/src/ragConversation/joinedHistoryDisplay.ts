import type {
  JoinedTimelineCursor,
  JoinedTimelineItem,
} from '../storage/conversationJoinedTimeline';
import { mayHaveConversationCheckpoint } from './conversationCheckpointInterruption';
import type { DisplayMessage } from './conversationDisplayMessage';
import type { EarlierRequest } from './earlierContinuation';
import {
  savedHistoryTranscript,
  type SavedHistoryDisplayItem,
  type SavedHistoryDisplayRow,
} from './conversationSavedHistoryDisplay';
import type { RetainedConversationTask } from './conversationTaskState';

/** The stored conversation that owns a row, with the version it was read at. */
export type StoredConversationLease = {
  readonly id: string;
  readonly version: number;
};

/** One entry of the joined reading. The conversation id and version belong to
 * the row, so citations, captions and an interrupted request keep their owner. */
export type JoinedHistoryEntry =
  | ({
      readonly conversation: StoredConversationLease;
      /** Stored outside the current session, so it can only be read. */
      readonly earlier: boolean;
      /** A conversation starts with this entry. */
      readonly begins?: JoinedTimelineItem['begins'];
    } & (
      | {
          readonly kind: 'turn';
          readonly row: SavedHistoryDisplayRow;
          readonly photoCount?: number;
        }
      | { readonly kind: 'card'; readonly card: RetainedConversationTask }
    ))
  /** One place for neighbouring stored rows that cannot be read. */
  | {
      readonly kind: 'unreadable';
      readonly begins?: JoinedTimelineItem['begins'];
    };

export type JoinedHistoryPage = {
  /** Oldest first, as the transcript is drawn. */
  readonly entries: readonly JoinedHistoryEntry[];
  readonly nextCursor: JoinedTimelineCursor | null;
  /** The conversation that new turns belong to, when a row was read. */
  readonly currentId?: string | null;
};
/** With `current`, the bodies are read only while that conversation is the one
 * that new turns belong to; otherwise the page is empty and names the other. */
export type ReadJoinedHistory = (
  signal: AbortSignal,
  cursor?: JoinedTimelineCursor,
  current?: string,
) => Promise<JoinedHistoryPage>;

/** A loaded entry with the display ids of its divider, question and answer.
 * Ids stay with the entry, so an older page never renames a mounted row. */
export type JoinedHistoryItem = {
  readonly entry: JoinedHistoryEntry;
  readonly markId: number;
  readonly questionId: number;
  readonly answerId: number;
  /** Kept with the entry, so a new live turn never replaces a running one. */
  readonly request?: EarlierRequest;
};

/** What the transcript draws at a place that holds no message. */
export type TimelineMark =
  | { readonly kind: 'session-start' }
  | { readonly kind: 'unreadable' }
  | {
      readonly kind: 'card';
      readonly card: RetainedConversationTask;
      readonly conversation: StoredConversationLease;
    };

const entryKey = (entry: JoinedHistoryEntry) =>
  entry.kind === 'unreadable'
    ? undefined
    : JSON.stringify([
        entry.conversation.id,
        entry.kind,
        entry.kind === 'turn' ? entry.row.id : entry.card.id,
      ]);

/** Put an older page above the loaded ones. */
export function prependJoinedHistory(
  entries: readonly JoinedHistoryEntry[],
  existing: readonly JoinedHistoryItem[],
  nextId: () => number,
): readonly JoinedHistoryItem[] {
  const known = new Set(existing.map(item => entryKey(item.entry)));
  return [
    ...entries.flatMap(entry => {
      const key = entryKey(entry);
      if (key !== undefined && known.has(key)) return [];
      const markId = nextId();
      const questionId = nextId();
      const answerId = nextId();
      const request = interruptedRequest(entry, questionId, answerId);
      return [
        {
          entry,
          markId,
          questionId,
          answerId,
          ...(request ? { request } : {}),
        },
      ];
    }),
    ...existing,
  ];
}

/** The rows of the current session. Its actions and its request state read only
 * these, never an entry of an earlier conversation. */
export const currentJoinedRows = (
  items: readonly JoinedHistoryItem[],
): readonly SavedHistoryDisplayItem[] =>
  items.flatMap(({ entry, questionId, answerId }) =>
    entry.kind === 'turn' && !entry.earlier
      ? [{ row: entry.row, questionId, answerId }]
      : [],
  );

/** The cards of the current session on one page, for its footer. */
export const currentJoinedCards = (
  entries: readonly JoinedHistoryEntry[],
): readonly RetainedConversationTask[] =>
  entries.flatMap(entry =>
    entry.kind === 'card' && !entry.earlier ? [entry.card] : [],
  );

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

/** The live turns are the first ones of their conversation: every stored entry
 * above them belongs to an earlier one. */
function liveTurnsBegin(items: readonly JoinedHistoryItem[]) {
  for (const { entry } of [...items].reverse()) {
    if (entry.kind !== 'unreadable') return entry.earlier;
    if (entry.begins) return false;
  }
  return false;
}

/** Only a request of an earlier conversation that stopped at a checkpoint can
 * continue there. */
function interruptedRequest(
  entry: JoinedHistoryEntry,
  questionId: number,
  answerId: number,
): EarlierRequest | undefined {
  if (entry.kind !== 'turn' || !entry.earlier) return undefined;
  const { row, conversation } = entry;
  if (
    !(row.kind === 'interrupted' || (row.kind === 'answer' && row.partial)) ||
    !mayHaveConversationCheckpoint(row.interruptionReason)
  )
    return undefined;
  const { id: requestId, question, createdAt } = row;
  return {
    requestId,
    conversation,
    question,
    createdAt,
    questionId,
    answerId,
  };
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
