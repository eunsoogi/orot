import type { RetainedConversationTask } from '../../ragConversation/conversationTaskState';
import type { SavedHistoryDisplayRow } from '../../ragConversation/conversationSavedHistoryDisplay';
import type {
  JoinedTimelineCursor,
  JoinedTimelineItem,
} from '../../storage/conversationJoinedTimeline';
import { conversationSavedHistoryDisplayOption } from './conversationSavedHistoryDisplayOption';
import type { createConversationSessionStorage } from './conversationSessionStorage';
import { fingerprint } from './evidenceUtils';

/** One entry of the joined reading. The conversation id and version belong to
 * the row, so citations, captions and an interrupted request keep their owner. */
export type JoinedHistoryEntry =
  | ({
      readonly conversation: { readonly id: string; readonly version: number };
      /** Stored outside the current session, so it can only be read. */
      readonly earlier: boolean;
      /** A conversation starts with this entry. */
      readonly begins?: 'conversation';
    } & (
      | {
          readonly kind: 'turn';
          readonly row: SavedHistoryDisplayRow;
          readonly photoCount?: number;
        }
      | { readonly kind: 'card'; readonly card: RetainedConversationTask }
    ))
  /** One place for neighbouring stored rows that cannot be read. */
  | { readonly kind: 'unreadable'; readonly begins?: 'conversation' };

export type ReadJoinedHistory = (
  signal: AbortSignal,
  cursor?: JoinedTimelineCursor,
) => Promise<{
  /** Oldest first, as the transcript is drawn. */
  readonly entries: readonly JoinedHistoryEntry[];
  readonly nextCursor: JoinedTimelineCursor | null;
}>;

type OpenStorage = ReturnType<typeof createConversationSessionStorage>;
type Storage = Awaited<ReturnType<OpenStorage>>;
const key = (item: { readonly id: string; readonly kind: string }) =>
  `${item.kind}:${item.id}`;
/** The body readers reject a whole request for a longer identity. */
const addressable = (item: JoinedTimelineItem) =>
  Boolean(item.id) && item.id.length <= 200 && item.sessionId.length <= 200;

/** Read the bodies of one conversation's rows with the reader that restores a
 * selected conversation, so both show the same content. */
async function readBodies(
  storage: Storage,
  items: readonly JoinedTimelineItem[],
  signal: AbortSignal,
  recheck: (afterWrites?: boolean) => Promise<void>,
): Promise<{
  readonly rows: readonly SavedHistoryDisplayRow[];
  readonly taskCards: readonly RetainedConversationTask[];
}> {
  const { sessionId, version } = items[0]!;
  const facade: Storage = {
    ...storage,
    // The joined page already chose these rows; the caller proves them again.
    async listTimeline(...args) {
      if (args[5]) await recheck(true);
      return {
        items: items.map(({ id, createdAt, kind }) => ({
          id,
          createdAt,
          kind,
          version,
        })),
        nextCursor: null,
      };
    },
    readTaskCards: (id, current, ids) =>
      storage.readTaskCards(id, current, ids, true, true),
  };
  const { rows, taskCards = [] } = await conversationSavedHistoryDisplayOption(
    async () => facade,
  )(sessionId, version, signal);
  return { rows, taskCards };
}

/** One damaged body must not stop the page. When the rows fail together, read
 * them one by one and leave out only the row that fails. A storage failure is
 * no row's fault: the caller's recheck then fails, and so does the page. */
async function readReadableBodies(
  ...[storage, items, signal, recheck]: Parameters<typeof readBodies>
): ReturnType<typeof readBodies> {
  try {
    return await readBodies(storage, items, signal, recheck);
  } catch (error) {
    if (signal.aborted) throw error;
    if (items.length === 1) return { rows: [], taskCards: [] };
  }
  const single = [];
  for (const item of items)
    single.push(await readReadableBodies(storage, [item], signal, recheck));
  return {
    rows: single.flatMap(body => body.rows),
    taskCards: single.flatMap(body => body.taskCards),
  };
}

/** Every stored turn and card of every conversation that is not hidden, page
 * by page. Display only: nothing read here enters a model request. */
export function conversationJoinedHistoryOption(
  openStorage: OpenStorage,
): ReadJoinedHistory {
  return async function readPage(signal, cursor) {
    const storage = await openStorage();
    const page = await storage.listJoinedTimeline(cursor);
    const stamp = fingerprint(page);
    // A removal, a new version or a new row between the two reads must not mix
    // two states on one page. The caller offers its usual retry.
    const recheck = async (afterWrites = false) => {
      const again = await storage.listJoinedTimeline(
        cursor,
        undefined,
        afterWrites,
      );
      if (signal.aborted || fingerprint(again) !== stamp)
        throw new Error('Conversation content changed during restoration.');
    };
    const owned = new Map<string, JoinedTimelineItem[]>();
    for (const item of page.items)
      if (addressable(item))
        owned.set(item.sessionId, [...(owned.get(item.sessionId) ?? []), item]);
    const found = new Map<
      string,
      { row: SavedHistoryDisplayRow } | { card: RetainedConversationTask }
    >();
    for (const [sessionId, items] of owned) {
      const { rows, taskCards } = await readReadableBodies(
        storage,
        items,
        signal,
        recheck,
      );
      for (const row of rows)
        found.set(`${sessionId}:${key({ id: row.id, kind: 'turn' })}`, { row });
      for (const card of taskCards)
        found.set(`${sessionId}:${key({ id: card.id, kind: 'task' })}`, {
          card,
        });
    }
    await recheck();

    const entries: JoinedHistoryEntry[] = [];
    let afterUnreadable = cursor?.afterUnreadable === true;
    // Neighbours share one line, also across conversations and pages. A start
    // inside such a run is kept on its line while that line is on this page.
    const addUnreadable = (begins?: 'conversation') => {
      const previous = entries.at(-1);
      if (previous?.kind === 'unreadable') {
        if (begins) entries[entries.length - 1] = { ...previous, begins };
      } else if (!afterUnreadable)
        entries.push({ kind: 'unreadable', ...(begins ? { begins } : {}) });
      afterUnreadable = true;
    };
    for (const item of page.items) {
      const body = found.get(`${item.sessionId}:${key(item)}`);
      if (!body) {
        addUnreadable(item.begins);
        continue;
      }
      afterUnreadable = false;
      const place = {
        conversation: { id: item.sessionId, version: item.version },
        earlier: item.earlier,
        ...(item.begins ? { begins: item.begins } : {}),
      };
      entries.push(
        'card' in body
          ? { ...place, kind: 'card', card: body.card }
          : {
              ...place,
              kind: 'turn',
              row: body.row,
              ...(item.photoCount ? { photoCount: item.photoCount } : {}),
            },
      );
    }
    if (page.unplaced) addUnreadable();
    const nextCursor = page.nextCursor && {
      ...page.nextCursor,
      ...(afterUnreadable ? { afterUnreadable: true as const } : {}),
    };
    // A page that only continues the line above it has nothing to show.
    if (!entries.length && nextCursor) return readPage(signal, nextCursor);
    return { entries: entries.reverse(), nextCursor };
  };
}
