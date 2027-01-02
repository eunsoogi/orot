import { STORAGE_TABLES } from '@orot/storage';
import type { SqlExecutor } from '@orot/storage';

import { EMBEDDING_MODELS_TABLE } from './ragEmbeddingModel';
import { withoutExistingPastHistory } from './ragPastHistoryIdentity';
import {
  reviewedMemoryChunkId,
  selectedRetiredReviewedMemoryIds,
} from './reviewedMemoryIdentity';
import {
  createEmbeddingSchemaIfAbsent,
  embeddingSchema,
  EMBEDDINGS_TABLE,
  EMBEDDING_SOURCES_TABLE,
  REMOVED_CHUNKS_TABLE,
  REMOVED_SOURCES_TABLE,
} from './ragEmbeddingSchemaShape';

const LOCAL_RECORD_TABLES_SQL = Object.values(STORAGE_TABLES)
  .map(({ table }) => `SELECT id FROM ${table}`)
  .join(' UNION ALL ');

export async function ensureRagEmbeddingDeletionSchema(
  executor: SqlExecutor,
): Promise<void> {
  await executor.execute(
    createEmbeddingSchemaIfAbsent(embeddingSchema.removedChunks),
  );
  await executor.execute(
    createEmbeddingSchemaIfAbsent(embeddingSchema.removedSources),
  );
  const sourceMap = await executor.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
    [EMBEDDING_SOURCES_TABLE],
  );
  await executor.execute(
    createEmbeddingSchemaIfAbsent(embeddingSchema.sources),
  );
  await executor.execute(
    createEmbeddingSchemaIfAbsent(embeddingSchema.sourceIndex),
  );
  if (sourceMap.rows.length === 0) {
    // Unmapped rows are disposable cache; durable tombstones are reserved for explicit deletion.
    await executor.execute(`DELETE FROM ${EMBEDDINGS_TABLE}`);
    await executor.execute(`DELETE FROM ${EMBEDDING_MODELS_TABLE}`);
  }
}

export async function installRagEmbeddingTables(executor: SqlExecutor) {
  for (const ddl of [embeddingSchema.models, embeddingSchema.vectors])
    await executor.execute(createEmbeddingSchemaIfAbsent(ddl));
}

/** Runs after the tables, in the caller's transaction. */
export async function installRagEmbeddingIndexes(executor: SqlExecutor) {
  await executor.execute(
    createEmbeddingSchemaIfAbsent(embeddingSchema.modelIndex),
  );
  await ensureRagEmbeddingDeletionSchema(executor);
}

export async function upsertRagEmbeddingSources(
  executor: SqlExecutor,
  chunkId: string,
  sourceRecordIds: readonly string[],
): Promise<void> {
  const uniqueSourceIds = [...new Set(sourceRecordIds)];
  await executor.execute(
    `DELETE FROM ${EMBEDDING_SOURCES_TABLE} WHERE chunk_id = ?`,
    [chunkId],
  );
  if (uniqueSourceIds.length === 0) return;
  await executor.execute(
    `INSERT OR IGNORE INTO ${EMBEDDING_SOURCES_TABLE} (chunk_id, source_record_id) SELECT ?, value FROM json_each(?)`,
    [chunkId, JSON.stringify(uniqueSourceIds)],
  );
}

export { assertRagEvidenceNotRemoved } from './ragEmbeddingWriteFences';

/** Reads fences and validates source roots and structured records against their owning tables. */
export async function findRemovedRagEvidence(
  executor: SqlExecutor,
  sourceRecordIds: readonly string[],
  chunkIds: readonly string[],
  rootSourceRecordIds: readonly string[],
  localRecordIds: readonly string[] = [],
): Promise<{
  sourceRecordIds: readonly string[];
  chunkIds: readonly string[];
}> {
  const [
    removedSources,
    missingSources,
    missingRecords,
    removedChunks,
    retiredMemory,
  ] = await Promise.all([
    sourceRecordIds.length === 0
      ? Promise.resolve({ rows: [] as readonly Record<string, unknown>[] })
      : executor.execute(
          `SELECT source_record_id FROM ${REMOVED_SOURCES_TABLE} WHERE source_record_id IN (SELECT value FROM json_each(?))`,
          [JSON.stringify([...new Set(sourceRecordIds)])],
        ),
    rootSourceRecordIds.length === 0
      ? Promise.resolve({ rows: [] as readonly Record<string, unknown>[] })
      : executor.execute(
          `SELECT requested.value AS source_record_id FROM json_each(?) AS requested WHERE NOT EXISTS (SELECT 1 FROM source_records WHERE id = requested.value)`,
          [JSON.stringify([...new Set(rootSourceRecordIds)])],
        ),
    localRecordIds.length === 0
      ? Promise.resolve({ rows: [] as readonly Record<string, unknown>[] })
      : executor.execute(
          `SELECT requested.value AS record_id FROM json_each(?) AS requested WHERE NOT EXISTS (SELECT 1 FROM (${LOCAL_RECORD_TABLES_SQL}) AS local_records WHERE local_records.id = requested.value)`,
          [JSON.stringify([...new Set(localRecordIds)])],
        ),
    chunkIds.length === 0
      ? Promise.resolve({ rows: [] as readonly Record<string, unknown>[] })
      : executor.execute(
          `SELECT chunk_id FROM ${REMOVED_CHUNKS_TABLE} WHERE chunk_id IN (SELECT value FROM json_each(?))`,
          [JSON.stringify([...new Set(chunkIds)])],
        ),
    selectedRetiredReviewedMemoryIds(executor, sourceRecordIds),
  ]);
  // A legacy graph may retain evidence after its source or structured-record row vanished.
  const removedSourceIds = new Set<string>();
  for (const row of [...removedSources.rows, ...missingSources.rows]) {
    if (typeof row.source_record_id === 'string')
      removedSourceIds.add(row.source_record_id);
  }
  const missingIds = missingRecords.rows.flatMap(row =>
    typeof row.record_id === 'string' ? [row.record_id] : [],
  );
  for (const id of await withoutExistingPastHistory(executor, missingIds))
    removedSourceIds.add(id);
  return {
    sourceRecordIds: [...removedSourceIds],
    chunkIds: [
      ...new Set([
        ...removedChunks.rows.flatMap(row =>
          typeof row.chunk_id === 'string' ? [row.chunk_id] : [],
        ),
        ...[...retiredMemory]
          .map(reviewedMemoryChunkId)
          .filter(id => chunkIds.includes(id)),
      ]),
    ],
  };
}

export {
  clearRagEvidence,
  deleteRagEvidence,
} from './ragEmbeddingEvidenceRetirement';
