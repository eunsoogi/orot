import type { ManualHistoryEntry } from '@orot/domain';
import { createManualHistoryRepository, type SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { savedManualHistorySource } from '../../aiFeatures/integration/manualHistoryEvidence';
import type { ProposedConversationChange } from '../../memory/conversationChangeText';
import { SqlCipherAgentMemoryStorage } from '../agentMemoryStorage';
import { applyConversationChanges } from '../conversationChanges';
import { manualHistoryMemory } from '../../memory/userStatementMemory';
import { readConversationChanges } from '../conversationChangeLines';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { installFirstWriteSchema } from '../firstWriteSchema';
import { serializeTransactions } from './serializeTransactions';

const linesOf = async (database: SqlDatabase, requestId: string) =>
  (await readConversationChanges(database, [requestId])).get(requestId) ?? [];

async function searchCopy(database: SqlDatabase, entry: ManualHistoryEntry) {
  const id = `search-copy:${entry.id}`;
  const { text, ...meta } = manualHistoryMemory(entry);
  await new SqlCipherAgentMemoryStorage(database).append({
    id,
    text,
    vector: new Float32Array(),
    tags: [],
    entities: [],
    importance: 0.7,
    reinforcements: 0,
    createdAt: 0,
    meta,
  });
  const revision = fingerprint({ text, meta });
  return { kind: 'reviewed_memory' as const, id, revision };
}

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
  /** What a lookup of these notes leaves with an answer. A lookup reads a
   * memory through the copy that the AI search keeps of it. */
  const lookedUp = async (texts: readonly string[]) => {
    const found = [];
    for (const entry of await history.list()) {
      if (!texts.includes(entry.details ?? '')) continue;
      const evidence = await history.getEvidence(entry.id);
      const record = evidence
        ? savedManualHistorySource(evidence)
        : await searchCopy(f.database, entry);
      const { id, revision } = record;
      found.push({
        reference: {
          sourceKind: evidence
            ? ('personal_record' as const)
            : ('reviewed_memory' as const),
          sourceId: id,
          sourceRevision: revision,
          evidenceId: id,
          evidenceRevision: revision,
          locator: {},
          effectiveTime: null,
          reviewState: 'unreviewed' as const,
        },
        records: [record],
      });
    }
    return found;
  };
  /** Stores a finished answer, as the app does before it carries out changes. */
  const say = async (
    question: string,
    proposed: readonly ProposedConversationChange[] = [],
    {
      sessionId = 'session',
      answer = 'A synthetic answer.',
      /** The memories or records, by their text, that this answer looked up. */
      read = [] as readonly string[],
    } = {},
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
      sources: await lookedUp(read),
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
