import { createAgentMemory } from '@orot/agent-memory';
import { createManualHistoryRepository, runMigrations } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/localEvidenceTestSupport';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import {
  enqueueExistingHistoryMemories,
  processStatementMemoryJobs,
} from '../userStatementMemoryProcessing';

test.each(['manual_history', 'conversation_user_statement'] as const)(
  'binds the stored %s source date to its original',
  async sourceKind => {
    const { database, close } = createHealthEvidenceTestDatabase();
    try {
      await runMigrations(database);
      const storage = new SqlCipherAgentMemoryStorage(database);
      const memory = await createAgentMemory({
        storage,
        embedder: {
          embed: async texts => texts.map(() => new Float32Array([1, 0])),
        },
      });
      let sourceId: string;
      let sourceDate: string;
      if (sourceKind === 'manual_history') {
        const original = await createManualHistoryRepository(database).create({
          kind: 'note',
          title: 'Synthetic history',
          details: 'The occurrence date is uncertain.',
          effectiveDate: { status: 'unknown' },
        });
        sourceId = original.id;
        sourceDate = original.recordedAt;
        await enqueueExistingHistoryMemories(database);
      } else {
        const artifacts = createConversationArtifactStorage(database);
        const sessionId = 'synthetic-session';
        await artifacts.createSession(
          sessionId,
          await artifacts.currentGeneration(),
        );
        sourceId = 'synthetic-turn';
        sourceDate = '2026-11-01T10:00:00.000Z';
        await artifacts.append({
          id: sourceId,
          sessionId,
          createdAt: sourceDate,
          providerId: 'synthetic',
          modelId: 'synthetic',
          status: 'complete',
          question: '저는 최근 두통이 있었던 것 같아요.',
          answer: 'Synthetic response',
          sources: [],
        });
      }
      await processStatementMemoryJobs(database, memory);
      const saved = await storage.listRecords();
      expect(saved).toHaveLength(1);
      const [record] = saved;
      expect(record.meta.provenance).toMatchObject({
        sourceReferences: [{ kind: sourceKind, id: sourceId }],
        sourceDates: [{ sourceId, date: sourceDate }],
        reviewState: 'user_stated',
      });

      // Recall consumes this field independently of the timestamp embedded in text.
      const forgedDate = '2000-01-01T10:00:00.000Z';
      await expect(
        storage.append({
          ...record,
          meta: {
            ...record.meta,
            provenance: {
              ...(record.meta.provenance as object),
              sourceDates: [{ sourceId, date: forgedDate }],
            },
          },
        }),
      ).rejects.toThrow(
        'User statement source date does not match the original.',
      );
      expect(await storage.listRecords()).toEqual(saved);
      await memory.close();
    } finally {
      close();
    }
  },
);
