/** Writes stored rows directly, damaged ones included, and reads every page. */
import type { SqlDatabase } from '@orot/storage';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import {
  modelA,
  signal,
  type JoinedStorage,
} from '../../../storage/testSupport/joinedConversationFixture';
import { conversationJoinedHistoryOption } from '../conversationJoinedHistoryOption';

/** Entry ids oldest first; `-` stands for the one line of unreadable rows. */
export async function readAll(storage: JoinedStorage) {
  const read = conversationJoinedHistoryOption(async () => storage);
  const pages: string[][] = [];
  let cursor: Parameters<typeof read>[1];
  do {
    const page = await read(signal, cursor);
    pages.push(
      page.entries.map(entry =>
        entry.kind === 'turn'
          ? entry.row.id
          : entry.kind === 'card'
            ? entry.card.id
            : '-',
      ),
    );
    cursor = page.nextCursor ?? undefined;
  } while (cursor && pages.length < 100);
  return pages;
}

/** Stores a result exactly as given, readable or not. */
export const insertAnswer = (
  database: SqlDatabase,
  id: string,
  createdAt: string,
  result: string,
  sessionId = 'owner',
) =>
  database.execute(
    'INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES (?, ?, ?, ?)',
    [id, sessionId, createdAt, result],
  );

/** Two empty conversations, `owner` and `other`. */
export async function withOwner(
  run: (database: SqlDatabase, storage: JoinedStorage) => Promise<void>,
) {
  await withMigratedDatabase(async ({ database }) => {
    const storage = createConversationArtifactStorage(database);
    const generation = await storage.currentGeneration();
    await storage.createSession('owner', generation);
    await storage.createSession('other', generation);
    await run(database, storage);
  });
}

/** The text of one complete stored answer. */
export const answer = (id: string, createdAt: string, fields: object = {}) =>
  JSON.stringify({
    id,
    sessionId: 'owner',
    createdAt,
    ...modelA,
    status: 'complete',
    question: 'Synthetic question',
    answer: 'Synthetic answer',
    sources: [],
    ...fields,
  });
