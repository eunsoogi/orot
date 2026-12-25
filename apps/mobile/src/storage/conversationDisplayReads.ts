import type { SqlDatabase } from '@orot/storage';
import { readCommittedScreen } from './committedScreenRead';
import { createConversationTaskCardStorage } from './conversationTaskCards';
import {
  conversationJoinedTimeline,
  type JoinedTimelineCursor,
} from './conversationJoinedTimeline';
import { conversationTimelinePages } from './conversationTimelinePages';

/** Reads that open a saved conversation. With `displayOnly` they use the
 * screen reader, so a running write cannot hold the first page. Model context
 * and `afterWrites` stay on the writer, behind the writes already queued. */
export function createConversationDisplayReads(
  database: SqlDatabase,
  ensure: () => Promise<void>,
) {
  const readers = (source: SqlDatabase) => ({
    timeline: conversationTimelinePages(source, ensure),
    cards: createConversationTaskCardStorage(source, ensure),
    joined: conversationJoinedTimeline(source, ensure),
  });
  type Readers = ReturnType<typeof readers>;
  const writer = readers(database);
  const choose = <T>(
    onReader: boolean | undefined,
    read: (source: Readers) => Promise<T>,
  ) =>
    onReader
      ? readCommittedScreen(database, source =>
          read(source === database ? writer : readers(source)),
        )
      : read(writer);
  return {
    listTimeline(
      ...[sessionId, version, cursor, limit, displayOnly, afterWrites]: [
        ...Parameters<Readers['timeline']>,
        afterWrites?: boolean,
      ]
    ) {
      return choose(displayOnly && !afterWrites, source =>
        source.timeline(sessionId, version, cursor, limit, displayOnly),
      );
    },
    /** One page across every conversation that is not hidden. */
    listJoinedTimeline(
      cursor?: JoinedTimelineCursor,
      limit?: number,
      afterWrites = false,
    ) {
      return choose(!afterWrites, source => source.joined(cursor, limit));
    },
    /** Whether new turns belong to another conversation than this one. Before
     * the first selection of a model no conversation is an earlier one. */
    async isEarlierConversation(sessionId: string) {
      await ensure();
      let earlier = false;
      await database.transaction(async tx => {
        const pointer = await tx.execute(
          "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'conversation_active_model'",
        );
        if (!pointer.rows.length) return;
        const { rows } = await tx.execute(
          'SELECT session_id FROM conversation_active_model WHERE singleton = 1',
        );
        earlier = Boolean(rows[0]) && rows[0]?.session_id !== sessionId;
      });
      return earlier;
    },
    readTaskCards(
      sessionId: string,
      version: number,
      ids?: readonly string[],
      displayOnly?: boolean,
      skipUnreadable?: boolean,
    ) {
      return choose(displayOnly, source =>
        source.cards.readTaskCards(sessionId, version, ids, skipUnreadable),
      );
    },
  };
}
