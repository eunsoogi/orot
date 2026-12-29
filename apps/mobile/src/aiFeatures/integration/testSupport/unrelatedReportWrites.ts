import type { SqlDatabase } from '@orot/storage';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { SqlCipherAgentMemoryStorage } from '../../../storage/agentMemoryStorage';
import { memoryRecord } from './featureServiceFixtures';

/** Use existing canonical encrypted writers, not raw SQL stand-ins. Prepare
 * the independent request before the selected report reads, as an ordinary
 * different conversation already open while background work completes. */
export async function prepareUnrelatedReportWrites(database: SqlDatabase) {
  const storage = createConversationArtifactStorage(database);
  const sessionId = 'unrelated-conversation';
  const id = 'unrelated-completion';
  const createdAt = '2035-01-01T08:00:00.000Z';
  await storage.createSession(sessionId, await storage.currentGeneration());
  await storage.startRequest({
    id,
    sessionId,
    sessionVersion: 0,
    question: 'Synthetic unrelated question',
    createdAt,
  });
  const memory = new SqlCipherAgentMemoryStorage(database);
  await memory.listRecords();
  const source = memoryRecord(2);
  const note = {
    ...source,
    meta: {
      ...source.meta,
      provenance: { reviewState: 'user_confirmed', sourceIds: [] },
    },
  };
  return {
    async turn() {
      await storage.append({
        id,
        sessionId,
        createdAt,
        question: 'Synthetic unrelated question',
        answer: 'Synthetic unrelated answer.',
        providerId: 'synthetic',
        modelId: 'synthetic',
        status: 'complete',
        sources: [],
        citations: [],
      });
      expect(await storage.read(id)).toMatchObject({
        id,
        answer: 'Synthetic unrelated answer.',
      });
    },
    async memory() {
      await memory.append(note);
      expect((await memory.listRecords()).map(record => record.id)).toContain(
        note.id,
      );
    },
  };
}
