import type { SqlDatabase } from '@orot/storage';
import { readCommittedScreen } from './committedScreenRead';
import { createConversationTaskCardStorage } from './conversationTaskCards';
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
    readTaskCards(
      ...[sessionId, version, ids, displayOnly]: [
        ...Parameters<Readers['cards']['readTaskCards']>,
        displayOnly?: boolean,
      ]
    ) {
      return choose(displayOnly, source =>
        source.cards.readTaskCards(sessionId, version, ids),
      );
    },
  };
}
