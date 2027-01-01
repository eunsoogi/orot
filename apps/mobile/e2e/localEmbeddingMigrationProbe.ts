import type { EvidenceChunk } from '@orot/rag';
import {
  legacyE5Model,
  unrelatedEmbeddingModel,
  legacyEmbeddingVector,
} from '../test-support/localEmbeddingModelFixture';
import { SqlCipherRagEmbeddingStorage } from '../src/storage/ragEmbeddingStorage';
import {
  prepareVectorRevisions,
  saveVectorRevision,
  readVectorRevisions,
} from '../src/storage/ragVectorStoreRevision';
import { openLocalAgentMemoryDatabase } from '../src/storage/secureDatabase';
import { localE5NativeBackend } from '../src/rag/localE5NativeBackend';

/** This runs only in the synthetic local-model test host, never in production. */
export async function seedLocalEmbeddingMigration(
  chunks: readonly EvidenceChunk[],
) {
  const database = await openLocalAgentMemoryDatabase();
  const storage = new SqlCipherRagEmbeddingStorage(database);
  const [first, second] = chunks;
  const inputs = [first, second].map(chunk => ({
    chunkId: chunk.id,
    vector: legacyEmbeddingVector,
    sourceRecordIds: chunk.metadata.sourceRecordIds,
  }));
  await storage.upsertBatch(legacyE5Model, inputs);
  await storage.upsertBatch(unrelatedEmbeddingModel, [inputs[1]]);
  await prepareVectorRevisions(database);
  await saveVectorRevision(database, legacyE5Model, first.id, 'a'.repeat(64));
  await saveVectorRevision(
    database,
    unrelatedEmbeddingModel,
    second.id,
    'b'.repeat(64),
  );
}

/** The actual encrypted connection must retain unrelated state after migration and cold reopen. */
export async function verifyLocalEmbeddingMigration(
  chunks: readonly EvidenceChunk[],
) {
  const database = await openLocalAgentMemoryDatabase();
  const storage = new SqlCipherRagEmbeddingStorage(database);
  const ids = chunks.map(chunk => chunk.id);
  const legacyRows = await database.execute(
    'SELECT chunk_id FROM rag_embeddings WHERE model_id = ?',
    [legacyE5Model.id],
  );
  const oldFingerprints = await readVectorRevisions(
    database,
    legacyE5Model,
    ids,
  );
  const oldModelRows = await database.execute(
    'SELECT model_id FROM rag_embedding_models WHERE model_id = ?',
    [legacyE5Model.id],
  );
  const unrelatedRows = await storage.listForModel(unrelatedEmbeddingModel);
  const unrelatedFingerprints = await readVectorRevisions(
    database,
    unrelatedEmbeddingModel,
    ids,
  );
  if (
    legacyRows.rows.length ||
    oldFingerprints.size ||
    oldModelRows.rows.length ||
    unrelatedRows.length !== 1 ||
    unrelatedRows[0].chunkId !== chunks[1].id ||
    unrelatedRows[0].vector.some(
      (value, index) => value !== legacyEmbeddingVector[index],
    ) ||
    unrelatedFingerprints.get(chunks[1].id) !== 'b'.repeat(64)
  ) {
    throw new Error(
      'The native model migration did not retire only the legacy embedding state.',
    );
  }
}

// The quantized checkpoint must produce the same vector for the same text,
// regardless of whether the caller indexes documents or embeds a query.
export async function verifyLocalEmbeddingBatchInvariance(
  chunks: readonly EvidenceChunk[],
) {
  const [alone] = await localE5NativeBackend.embedBatch(
    [chunks[0].text],
    'query',
    'granite-synthetic-single',
  );
  const [mixed] = await localE5NativeBackend.embedBatch(
    [chunks[0].text, chunks[1].text.repeat(4)],
    'document',
    'granite-synthetic-mixed',
  );
  if (
    alone.length !== 384 ||
    mixed.length !== alone.length ||
    alone.some((value, index) => value !== mixed[index])
  ) {
    throw new Error(
      'The native Granite vector changed across query/document batch shapes.',
    );
  }
}
