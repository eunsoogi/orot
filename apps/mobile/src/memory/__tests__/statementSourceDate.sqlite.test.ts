import { createAgentMemory } from '@orot/agent-memory';
import { createManualHistoryRepository, runMigrations } from '@orot/storage';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/testSupport/localEvidenceTestSupport';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { enqueueExistingHistoryMemories } from '../userStatementMemoryProcessing';
import { processAsEarlier } from '../testSupport/earlierStatementCopies';

test.each(['manual_history', 'conversation_user_statement'] as const)(
  'binds the stored %s source date to its original',
  async sourceKind => {
    const directory = mkdtempSync(join(tmpdir(), 'orot-statement-date-'));
    const path = join(directory, 'memory.sqlite');
    let connection = createHealthEvidenceTestDatabase(path);
    try {
      const { database } = connection;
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
      await processAsEarlier(database, memory);
      const saved = await storage.listRecords();
      expect(saved).toHaveLength(1);
      const [record] = saved;
      expect(record.meta.provenance).toMatchObject({
        sourceReferences: [{ kind: sourceKind, id: sourceId }],
        sourceDates: [{ sourceId, date: sourceDate }],
        reviewState: 'user_stated',
      });

      // Recall consumes this field independently of the timestamp embedded in text.
      const wrongDate = {
        ...record,
        meta: {
          ...record.meta,
          provenance: {
            ...(record.meta.provenance as object),
            sourceDates: [{ sourceId, date: '2000-01-01T10:00:00.000Z' }],
          },
        },
      };
      const mismatch =
        'User statement source date does not match the original.';
      await expect(storage.append(wrongDate)).rejects.toThrow(mismatch);
      await memory.close();

      connection.close();
      connection = createHealthEvidenceTestDatabase(path);
      const reopened = new SqlCipherAgentMemoryStorage(connection.database);
      const existing = await reopened.listRecords();
      expect(existing).toEqual(saved);
      await reopened.compact([...existing]);
      const compactError = await reopened.compact([wrongDate]).then(
        () => undefined,
        (error: Error) => error.message,
      );

      connection.close();
      connection = createHealthEvidenceTestDatabase(path);
      const afterCompaction = new SqlCipherAgentMemoryStorage(
        connection.database,
      );
      expect({
        error: compactError,
        records: await afterCompaction.listRecords(),
        removedIds: await afterCompaction.listRemovedSourceIds(),
      }).toEqual({ error: mismatch, records: saved, removedIds: [] });

      // Simulate an existing row written before source-date validation.
      await connection.database.execute(
        'UPDATE agent_memory_records SET record_json = ? WHERE id = ?',
        [
          JSON.stringify({ ...wrongDate, vector: Array.from(record.vector) }),
          record.id,
        ],
      );
      expect(await afterCompaction.listRecords()).toEqual([wrongDate]);
      await afterCompaction.compact(saved);
      expect(await afterCompaction.listRecords()).toEqual(saved);
      expect(await afterCompaction.listRemovedSourceIds()).toEqual([]);
    } finally {
      connection.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
