import { createManualHistoryRepository, type SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import type { ProposedConversationChange } from '../../memory/conversationChangeText';
import { applyConversationChanges } from '../conversationChanges';
import { readConversationChanges } from '../conversationChangeLines';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { installFirstWriteSchema } from '../firstWriteSchema';
import { serializeTransactions } from './serializeTransactions';

const linesOf = async (database: SqlDatabase, requestId: string) =>
  (await readConversationChanges(database, [requestId])).get(requestId) ?? [];

/** One conversation store in which a synthetic person sends messages and a
 * synthetic model proposes changes. */
export async function conversationChangeFixture(path = ':memory:') {
  const f = openSqliteTestDatabase(path);
  await prepareBorrowedDatabase(f.database);
  serializeTransactions(f.database);
  const storage = createConversationArtifactStorage(f.database);
  // The app creates its tables at the start, before anything is written.
  await storage.currentGeneration();
  await f.database.transaction(installFirstWriteSchema);
  const history = createManualHistoryRepository(f.database);
  const sessions = new Set<string>();
  let turns = 0;
  /** Stores a finished answer, as the app does before it carries out changes. */
  const say = async (
    question: string,
    proposed: readonly ProposedConversationChange[] = [],
    { sessionId = 'session', answer = 'A synthetic answer.' } = {},
  ) => {
    if (!sessions.has(sessionId)) {
      sessions.add(sessionId);
      await storage.createSession(sessionId, await storage.currentGeneration());
    }
    const requestId = `turn-${++turns}`;
    const createdAt = new Date(Date.UTC(2026, 10, 22, 0, turns)).toISOString();
    await storage.startRequest({
      id: requestId,
      sessionId,
      sessionVersion: 0,
      question,
      createdAt,
    });
    await storage.append({
      id: requestId,
      sessionId,
      question,
      createdAt,
      providerId: 'synthetic',
      modelId: 'synthetic',
      answer,
      status: 'complete',
      sources: [],
    });
    await applyConversationChanges(
      f.database,
      { requestId, sessionId, question },
      proposed,
    );
    return { requestId, lines: await linesOf(f.database, requestId) };
  };
  return {
    ...f,
    storage,
    history,
    say,
    lines: (requestId: string) => linesOf(f.database, requestId),
    memories: async () =>
      (await history.list())
        .filter(({ id }) => id.startsWith('conversation-local-memory:'))
        .map(({ details }) => details)
        .sort(),
    records: async () =>
      (await history.list())
        .filter(({ id }) => !id.startsWith('conversation-local-memory:'))
        .map(({ details }) => details)
        .sort(),
    sourceOf: async (text: string) => {
      const { rows } = await f.database.execute(
        `SELECT s.request_id FROM conversation_change_sources s JOIN manual_history_entries e ON e.id = s.entry_id
         WHERE json_extract(e.payload_json, '$.details') = ?`,
        [text],
      );
      return rows.map(row => row.request_id);
    },
  };
}

export const save = (
  text: string,
  from: string,
  item: 'memory' | 'record' = 'memory',
): ProposedConversationChange => ({ item, action: 'save', text, from });
export const change = (
  words: string,
  text: string,
  from: string,
  item: 'memory' | 'record' = 'memory',
): ProposedConversationChange => ({
  item,
  action: 'change',
  text,
  from,
  target: { words },
});
export const forget = (
  words: string,
  item: 'memory' | 'record' = 'memory',
): ProposedConversationChange => ({
  item,
  action: 'forget',
  target: { words },
});
