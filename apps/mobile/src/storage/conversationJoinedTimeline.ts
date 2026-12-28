import type { SqlDatabase } from '@orot/storage';
import { suppressExplicitlyRemovedHistory } from './conversationHistoryDisplayAncestorFence';
import {
  joinedTimelineSql,
  unplacedTimelineSql,
} from './conversationJoinedTimelineQuery';

/** The exact place of the last read entry, in the order of the joined pages. */
export type JoinedTimelineCursor = {
  readonly createdAt: string;
  readonly id: string;
  readonly kind: 'turn' | 'task';
  readonly sessionId: string;
  /** The page above ended in a row that cannot be read, so unreadable rows
   * that follow directly belong to the line already shown there. */
  readonly afterUnreadable?: true;
};

export type JoinedTimelineItem = Omit<
  JoinedTimelineCursor,
  'afterUnreadable'
> & {
  readonly version: number;
  /** Stored outside the current session, so it can only be read. */
  readonly earlier: boolean;
  /** A session starts here: the app started or the model changed. A start from
   * before starts were recorded is known only where the conversation changes. */
  readonly begins?: 'session' | 'conversation';
  /** In the current conversation, but before its newest session. */
  readonly pastSession?: true;
  readonly photoCount?: number;
};

export type JoinedTimelinePage = {
  /** Newest first. */
  readonly items: readonly JoinedTimelineItem[];
  readonly nextCursor: JoinedTimelineCursor | null;
  /** Rows without a readable time or id exist. They have no known place, so
   * they follow the oldest entry, on the last page only. */
  readonly unplaced: boolean;
  /** The conversation that new turns belong to. Absent when no row was read. */
  readonly currentId?: string | null;
};

/** Read one page across every conversation that is not hidden, newest first by
 * time, row id, kind and conversation id. Rows stay in their conversation and
 * nothing is written. Bodies are read separately, by conversation. */
export function conversationJoinedTimeline(
  database: SqlDatabase,
  ensure: () => Promise<void>,
) {
  return async (
    cursor?: JoinedTimelineCursor,
    limit = 10,
  ): Promise<JoinedTimelinePage> => {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50)
      throw new RangeError('Invalid conversation timeline page.');
    await ensure();
    let page!: JoinedTimelinePage;
    await database.transaction(async tx => {
      // The first selection of a model creates the pointer's table.
      const pointer = await tx.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'conversation_active_model'",
      );
      const sql = joinedTimelineSql(
        pointer.rows.length
          ? '(SELECT session_id FROM conversation_active_model WHERE singleton = 1)'
          : 'NULL',
      );
      const items: (JoinedTimelineItem & { readonly start: number })[] = [];
      let from = cursor;
      let currentId: string | null | undefined;
      // One more entry than the page needs proves a next page and decides
      // whether the oldest entry begins its conversation. Entries that are
      // never shown are dropped after selection; only then is more read, in
      // growing steps, so a long run of them cannot leave an empty page.
      let count = limit + 1;
      for (let more = true; more && items.length <= limit;) {
        const { rows } = await tx.execute(sql, [
          from?.createdAt ?? null,
          from?.id ?? null,
          from?.kind ?? null,
          from?.sessionId ?? null,
          count,
        ]);
        currentId ??= rows[0]?.current_id as typeof currentId;
        const read = rows.map(row => ({
          createdAt: row.created_at as string,
          id: row.id as string,
          kind: row.kind as JoinedTimelineItem['kind'],
          sessionId: row.session_id as string,
          version: row.version as number,
          earlier: row.session_id !== row.current_id,
          start: row.session_start as number,
          ...(row.session_id === row.current_id &&
          (row.session_start as number) < ((row.newest_start as number) ?? 0)
            ? { pastSession: true as const }
            : {}),
          ...(typeof row.photo_count === 'number'
            ? { photoCount: row.photo_count }
            : {}),
        }));
        const hidden = new Set(
          await suppressExplicitlyRemovedHistory(
            tx,
            rows.flatMap(row => (row.answer ? [row.id as string] : [])),
          ),
        );
        items.push(
          ...read.filter(
            (item, index) =>
              !rows[index]?.retired &&
              !(item.kind === 'turn' && hidden.has(item.id)),
          ),
        );
        more = rows.length === count;
        from = read.at(-1);
        count = Math.min(count * 2, 200);
      }
      const shown = items.slice(0, limit);
      const last = items.length > limit ? shown.at(-1) : undefined;
      page = {
        items: shown.map(({ start, ...item }, index) => {
          const older = items[index + 1];
          const same = older?.sessionId === item.sessionId;
          if (same && start <= older.start) return item;
          return {
            ...item,
            begins:
              older && start ? ('session' as const) : ('conversation' as const),
          };
        }),
        nextCursor: last
          ? {
              createdAt: last.createdAt,
              id: last.id,
              kind: last.kind,
              sessionId: last.sessionId,
            }
          : null,
        unplaced: last
          ? false
          : (await tx.execute(unplacedTimelineSql)).rows[0]?.unplaced === 1,
        ...(currentId === undefined ? {} : { currentId }),
      };
    });
    return page;
  };
}
