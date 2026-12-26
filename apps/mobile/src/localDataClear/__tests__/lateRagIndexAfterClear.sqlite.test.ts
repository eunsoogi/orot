import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import { createAgentMemory } from '@orot/agent-memory';
import type { SqlDatabase } from '@orot/storage';
import { deferred } from '../../../test-support/deferred';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { buildMemoryEvidence } from '../../aiFeatures/integration/memoryEvidence';
import { removeAllLocalDataWithMemory } from '../../memory/removeAllLocalDataWithMemory';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import {
  document,
  installFingerprint,
  store,
} from '../../storage/testSupport/vectorStore';
import {
  readCommitted,
  withAppDatabase,
} from '../testSupport/localDataClearFixture';

beforeEach(installFingerprint);

async function saveMemoryChunk(database: SqlDatabase, memoryKey: string) {
  const storage = new SqlCipherAgentMemoryStorage(database);
  const memory = await createAgentMemory({
    storage,
    embedder: {
      embed: async texts => texts.map(() => new Float32Array([1, 0])),
    },
  });
  const id = await memory.remember({
    memoryKey,
    text: 'Synthetic reviewed memory ' + memoryKey,
    kind: 'task_context',
    provenance: { sourceIds: [], reviewState: 'human_reviewed' },
  });
  await memory.close();
  const registry = new LocalEvidenceReferenceRegistry();
  const { chunks } = await buildMemoryEvidence({
    records: await storage.listRecords(),
    storage,
    registry,
  });
  const chunk = registry.localSearchChunk(chunks[0]);
  expect(chunk.metadata.sourceId).toBe(id);
  return { id, chunk };
}

async function indexRows(database: SqlDatabase) {
  return {
    sources: (await database.execute('SELECT * FROM rag_embedding_sources'))
      .rows,
    vectors: (await database.execute('SELECT chunk_id FROM rag_embeddings'))
      .rows,
    models: (
      await database.execute('SELECT model_id FROM rag_embedding_models')
    ).rows,
    revisions: (
      await database.execute(
        'SELECT chunk_id FROM rag_vector_document_revisions',
      )
    ).rows,
  };
}

test.each([false, true])(
  'an in-flight memory search cannot recreate deleted index data (previous index: %s)',
  warm =>
    withAppDatabase(async ({ database, filename }) => {
      const { id, chunk } = await saveMemoryChunk(database, 'old');
      const { vectors, embeddings } = store(database);
      if (warm) {
        await vectors.addDocuments([document(chunk)]);
        expect((await indexRows(database)).sources).toEqual([
          { chunk_id: chunk.id, source_record_id: id },
        ]);
      }
      expect(
        (
          await database.execute(
            "SELECT 1 FROM sqlite_temp_master WHERE type = 'table' AND name = 'cleared_local_records'",
          )
        ).rows,
      ).toEqual([]);
      expect(
        (await database.execute('SELECT chunk_id FROM rag_embedding_sources'))
          .rows,
      ).toHaveLength(warm ? 1 : 0);
      const started = deferred();
      const result = deferred<number[][]>();
      embeddings.embedDocuments.mockImplementationOnce(async () => {
        started.resolve();
        return result.promise;
      });
      const searching = vectors
        .addDocuments([document(chunk)])
        .then(() =>
          vectors.similaritySearchVectorWithScore([1, 0], 1, {
            candidates: [chunk],
          }),
        )
        .then(
          hits => ({ hits }),
          (error: Error) => ({ error: error.message }),
        );
      await started.promise;
      await removeAllLocalDataWithMemory({ removeFiles: async () => [] });
      expect(
        (await database.execute('SELECT id FROM agent_memory_records')).rows,
      ).toEqual([]);
      result.resolve([[1, 0]]);
      const outcome = await searching;
      expect(await readCommitted(filename, indexRows)).toEqual({
        sources: [],
        vectors: [],
        models: [],
        revisions: [],
      });
      expect(outcome).toEqual({
        error: expect.stringContaining('belongs to deleted local data'),
      });
    }),
);

test('content saved after the clear is indexed and found', () =>
  withAppDatabase(async ({ database }) => {
    const old = await saveMemoryChunk(database, 'old');
    const { vectors } = store(database);
    await vectors.addDocuments([document(old.chunk)]);
    await removeAllLocalDataWithMemory({ removeFiles: async () => [] });
    const fresh = await saveMemoryChunk(database, 'fresh');
    expect(fresh.id).not.toBe(old.id);
    await expect(
      vectors.addDocuments([document(fresh.chunk)]),
    ).resolves.toEqual([fresh.chunk.id]);
    expect(
      await vectors.similaritySearchVectorWithScore([1, 0], 1, {
        candidates: [fresh.chunk],
      }),
    ).toEqual([[document(fresh.chunk), 1]]);
    expect((await indexRows(database)).sources).toEqual([
      { chunk_id: fresh.chunk.id, source_record_id: fresh.id },
    ]);
  }));

test('a mixed batch cannot leave fresh or deleted index rows from a refused write', () =>
  withAppDatabase(async ({ database, filename }) => {
    const old = await saveMemoryChunk(database, 'old');
    const { vectors } = store(database);
    await vectors.addDocuments([document(old.chunk)]);
    await removeAllLocalDataWithMemory({ removeFiles: async () => [] });
    const fresh = await saveMemoryChunk(database, 'fresh');
    await expect(
      vectors.addDocuments([document(fresh.chunk), document(old.chunk)]),
    ).rejects.toThrow('belongs to deleted local data');
    expect(await readCommitted(filename, indexRows)).toEqual({
      sources: [],
      vectors: [],
      models: [],
      revisions: [],
    });
    await expect(
      vectors.addDocuments([document(fresh.chunk)]),
    ).resolves.toEqual([fresh.chunk.id]);
    expect(
      await vectors.similaritySearchVectorWithScore([1, 0], 1, {
        candidates: [fresh.chunk],
      }),
    ).toEqual([[document(fresh.chunk), 1]]);
  }));
