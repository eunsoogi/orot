import { createAgentMemory } from '@orot/agent-memory';
import { createManualHistoryRepository, type SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { providerVisiblePersistedMemory } from '../../memory/providerVisibleMemory';
import { enqueueExistingHistoryMemories } from '../../memory/userStatementMemoryProcessing';
import { processAsEarlier } from '../../memory/testSupport/earlierStatementCopies';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { applyConversationChanges } from '../../storage/conversationChanges';

const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

/** One synthetic app database on disk that the production writers fill, and
 * that a test can close and open again. */
export async function savedConversationNotes() {
  const directory = mkdtempSync(join(tmpdir(), 'conversation-notes-'));
  let connection: ReturnType<typeof openSqliteTestDatabase>;
  let database: SqlDatabase;
  let minute = 0;
  const open = async () => {
    connection = openSqliteTestDatabase(join(directory, 'synthetic.db'));
    ({ database } = connection);
    await prepareBorrowedDatabase(database);
  };
  await open();
  const conversations = () => createConversationArtifactStorage(database);
  const now = () =>
    new Date(Date.UTC(2026, 10, 22, 0, (minute += 1))).toISOString();
  // What the person writes or corrects follows the order of the turns.
  const history = () => createManualHistoryRepository(database, { clock: now });
  const ask = async (
    sessionId: string,
    requestId: string,
    question: string,
  ) => {
    const createdAt = now();
    const storage = conversations();
    if ((await storage.activeSessionVersion(sessionId)) === null)
      await storage.createSession(sessionId, await storage.currentGeneration());
    await storage.startRequest({
      id: requestId,
      sessionId,
      sessionVersion: 0,
      question,
      createdAt,
    });
    return createdAt;
  };
  const answer = (
    sessionId: string,
    requestId: string,
    question: string,
    createdAt: string,
  ) =>
    conversations().append({
      id: requestId,
      sessionId,
      question,
      createdAt,
      providerId: 'synthetic',
      modelId: 'synthetic',
      answer: 'An unrelated synthetic answer.',
      status: 'complete',
      sources: [],
    });
  return {
    database: () => database,
    conversations,
    history,
    storage: () => new SqlCipherAgentMemoryStorage(database),
    async reopen() {
      connection.close();
      await open();
    },
    /** A turn after which the app kept the sentence by itself. */
    async automatic(sessionId: string, requestId: string, question: string) {
      const createdAt = await ask(sessionId, requestId, question);
      await answer(sessionId, requestId, question, createdAt);
      const save = () =>
        applyConversationChanges(database, { requestId, sessionId, question }, [
          { item: 'memory', action: 'save', from: question, text: question },
        ]);
      return { results: await save(), save };
    },
    /** A turn in which the person asked to keep the sentence. */
    async asked(sessionId: string, requestId: string, statement: string) {
      const question = '기억해 줘: ' + statement;
      const createdAt = await ask(sessionId, requestId, question);
      await answer(sessionId, requestId, question, createdAt);
      return applyConversationChanges(
        database,
        { requestId, sessionId, question },
        [],
      );
    },
    /** What an earlier build left: notes that were never put into the index. */
    async forgetIndex() {
      await database.execute('DELETE FROM user_statement_memory_jobs');
      await database.execute('DELETE FROM agent_memory_records');
      await database.execute('DELETE FROM agent_memory_removed_sources');
    },
    /** One run of the app's background worker. */
    async index() {
      const memory = await createAgentMemory({
        storage: new SqlCipherAgentMemoryStorage(database),
        embedder: {
          embed: async texts => texts.map(() => Float32Array.of(1, 0)),
        },
      });
      try {
        await enqueueExistingHistoryMemories(database);
        return await processAsEarlier(database, memory);
      } finally {
        await memory.close();
      }
    },
    notes: async () =>
      (await history().list()).map(({ id, details }) => ({ id, details })),
    /** The two ports a lookup reads memories through, as the app builds them. */
    memoryPorts() {
      const memoryStorage = new SqlCipherAgentMemoryStorage(database);
      return {
        memoryStorage,
        loadMemoryRecords: async () =>
          (await memoryStorage.listRecords()).filter(
            providerVisiblePersistedMemory,
          ),
      };
    },
    close() {
      connection.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
export type SavedConversationNotes = Awaited<
  ReturnType<typeof savedConversationNotes>
>;
