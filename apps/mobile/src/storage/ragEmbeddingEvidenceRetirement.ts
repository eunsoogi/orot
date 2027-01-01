import type { SqlExecutor } from '@orot/storage';
import { EMBEDDING_MODELS_TABLE } from './ragEmbeddingModel';
import {
  EMBEDDINGS_TABLE,
  EMBEDDING_SOURCES_TABLE,
  REMOVED_CHUNKS_TABLE,
  REMOVED_SOURCES_TABLE,
} from './ragEmbeddingSchemaShape';

/** Fences source and chunk identities in the same transaction that removes their vectors. */
export async function deleteRagEvidence(
  executor: SqlExecutor,
  sourceRecordIds: readonly string[],
  chunkIds: readonly string[],
): Promise<void> {
  const uniqueSourceIds = [...new Set(sourceRecordIds.filter(Boolean))];
  const uniqueChunkIds = [...new Set(chunkIds.filter(Boolean))];
  if (uniqueSourceIds.length > 0) {
    await executor.execute(
      `INSERT OR IGNORE INTO ${REMOVED_SOURCES_TABLE} (source_record_id) SELECT value FROM json_each(?)`,
      [JSON.stringify(uniqueSourceIds)],
    );
  }
  const associatedChunks =
    uniqueSourceIds.length === 0
      ? []
      : await executor
          .execute(
            `SELECT DISTINCT chunk_id FROM ${EMBEDDING_SOURCES_TABLE} WHERE source_record_id IN (SELECT value FROM json_each(?))`,
            [JSON.stringify(uniqueSourceIds)],
          )
          .then(result =>
            result.rows.flatMap(row =>
              typeof row.chunk_id === 'string' ? [row.chunk_id] : [],
            ),
          );
  const allChunkIds = [...new Set([...uniqueChunkIds, ...associatedChunks])];
  if (allChunkIds.length > 0) {
    const idsJson = JSON.stringify(allChunkIds);
    await executor.execute(
      `INSERT OR IGNORE INTO ${REMOVED_CHUNKS_TABLE} (chunk_id) SELECT value FROM json_each(?)`,
      [idsJson],
    );
    await executor.execute(
      `DELETE FROM ${EMBEDDINGS_TABLE} WHERE chunk_id IN (SELECT value FROM json_each(?))`,
      [idsJson],
    );
    await executor.execute(
      `DELETE FROM ${EMBEDDING_SOURCES_TABLE} WHERE chunk_id IN (SELECT value FROM json_each(?))`,
      [idsJson],
    );
  }
}

/** Fences every mapped source and chunk before removing the complete vector index. */
export async function clearRagEvidence(
  executor: SqlExecutor,
  sourceRecordIds: readonly string[],
): Promise<void> {
  const uniqueSourceIds = [...new Set(sourceRecordIds.filter(Boolean))];
  if (uniqueSourceIds.length > 0) {
    await executor.execute(
      `INSERT OR IGNORE INTO ${REMOVED_SOURCES_TABLE} (source_record_id) SELECT value FROM json_each(?)`,
      [JSON.stringify(uniqueSourceIds)],
    );
  }
  // A full clear can receive no source list, so persist fences from the map before deleting it.
  await executor.execute(
    `INSERT OR IGNORE INTO ${REMOVED_SOURCES_TABLE} (source_record_id) SELECT DISTINCT source_record_id FROM ${EMBEDDING_SOURCES_TABLE}`,
  );
  await executor.execute(
    `INSERT OR IGNORE INTO ${REMOVED_CHUNKS_TABLE} (chunk_id) SELECT DISTINCT chunk_id FROM ${EMBEDDINGS_TABLE}`,
  );
  await executor.execute(
    `INSERT OR IGNORE INTO ${REMOVED_CHUNKS_TABLE} (chunk_id) SELECT DISTINCT chunk_id FROM ${EMBEDDING_SOURCES_TABLE}`,
  );
  await executor.execute(`DELETE FROM ${EMBEDDINGS_TABLE}`);
  await executor.execute(`DELETE FROM ${EMBEDDING_SOURCES_TABLE}`);
  await executor.execute(`DELETE FROM ${EMBEDDING_MODELS_TABLE}`);
}
