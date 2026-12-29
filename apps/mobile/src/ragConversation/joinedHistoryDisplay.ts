import type {
  JoinedTimelineCursor,
  JoinedTimelineItem,
} from '../storage/conversationJoinedTimeline';
import { mayHaveConversationCheckpoint } from './conversationCheckpointInterruption';
import type { EarlierRequest } from './earlierContinuation';
import type {
  SavedHistoryDisplayItem,
  SavedHistoryDisplayRow,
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
      /** A session or a conversation starts with this entry. */
      readonly begins?: JoinedTimelineItem['begins'];
      /** Before the newest session of the current conversation. */
      readonly pastSession?: true;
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
  /** Reports the ids of shown conversations that were hidden or deleted. */
  readonly watch?: (
    shown: readonly StoredConversationLease[],
    signal: AbortSignal,
    onGone: (ids: ReadonlySet<string>) => void,
  ) => void;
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
  /** Without words where only a change of conversation is known. */
  | {
      readonly kind: 'session-start';
      readonly words?: true;
      readonly sessionId?: string;
    }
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

/** The earlier conversations that the loaded entries belong to. */
export const earlierConversations = (items: readonly JoinedHistoryItem[]) => [
  ...new Map(
    items.flatMap(({ entry }) =>
      entry.kind !== 'unreadable' && entry.earlier
        ? [[entry.conversation.id, entry.conversation] as const]
        : [],
    ),
  ).values(),
];

export const withoutConversations = (
  items: readonly JoinedHistoryItem[],
  ids: ReadonlySet<string>,
) =>
  items.filter(
    ({ entry }) =>
      entry.kind === 'unreadable' || !ids.has(entry.conversation.id),
  );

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

/** A request that stopped at a checkpoint can continue at its own place, in
 * the current conversation as in an earlier one. */
function interruptedRequest(
  entry: JoinedHistoryEntry,
  questionId: number,
  answerId: number,
): EarlierRequest | undefined {
  if (entry.kind !== 'turn') return undefined;
  const { row, conversation } = entry;
  if (
    row.kind === 'authored' ||
    (row.kind === 'answer' && !row.partial) ||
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
    ...(row.kind !== 'interrupted' && row.initialResponse
      ? { initialResponse: row.initialResponse }
      : {}),
  };
}
