import type { SqlExecutor } from '@orot/storage';
import { reviewedMemoryChunkId } from './reviewedMemoryIdentity';
import { deleteRagEvidence } from './ragEmbeddingEvidenceRetirement';
import { hasExactEmbeddingSchema } from './ragEmbeddingSchemaShape';
import {
  hasExactVectorRevisionSchema,
  VECTOR_REVISIONS_TABLE,
} from './ragVectorStoreRevision';

/** Read the precise remaining cleanup before opening a write transaction.
 * The writer repeats this proof in its own transaction. */
async function pendingReviewedMemoryVectors(
  tx: SqlExecutor,
  memoryIds: readonly string[],
) {
  if (!memoryIds.length) return { chunks: [], revisionExists: false };
  const ids = [...new Set(memoryIds.map(reviewedMemoryChunkId))];
  const { rows } = await tx.execute(
    "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('rag_embeddings','rag_embedding_sources','rag_embedding_removed_chunks','rag_vector_document_revisions')",
  );
  // A standalone owner without an installed index has no vectors to erase.
  // Canonical storage setup reconciles its marker when that index is opened.
  if (!rows.length) return { chunks: [], revisionExists: false };
  if (!(await hasExactEmbeddingSchema(tx)))
    throw new Error('Reviewed Memory vector ownership is unavailable.');
  const revisionExists = rows.some(row => row.name === VECTOR_REVISIONS_TABLE);
  if (revisionExists && !(await hasExactVectorRevisionSchema(tx)))
    throw new Error(
      'Reviewed Memory vector revision ownership is unavailable.',
    );
  const key = JSON.stringify(ids);
  const { rows: pending } = await tx.execute(
    `SELECT value FROM json_each(?1) WHERE
      NOT EXISTS (SELECT 1 FROM rag_embedding_removed_chunks WHERE chunk_id=value)
      OR EXISTS (SELECT 1 FROM rag_embeddings WHERE chunk_id=value)
      OR EXISTS (SELECT 1 FROM rag_embedding_sources WHERE chunk_id=value)
      ${revisionExists ? 'OR EXISTS (SELECT 1 FROM rag_vector_document_revisions WHERE chunk_id=value)' : ''}`,
    [key],
  );
  return { chunks: pending.map(row => String(row.value)), revisionExists };
}

export async function needsReviewedMemoryVectorRetirement(
  tx: SqlExecutor,
  memoryIds: readonly string[],
): Promise<boolean> {
  return (await pendingReviewedMemoryVectors(tx, memoryIds)).chunks.length > 0;
}

/** Retire only proved memory chunks across every model and revision. The
 * caller owns the deletion transaction; no source-wide tombstone is written. */
export async function retireReviewedMemoryVectors(
  tx: SqlExecutor,
  memoryIds: readonly string[],
): Promise<void> {
  const { chunks, revisionExists } = await pendingReviewedMemoryVectors(
    tx,
    memoryIds,
  );
  if (!chunks.length) return;
  await deleteRagEvidence(tx, [], chunks);
  if (revisionExists)
    await tx.execute(
      `DELETE FROM ${VECTOR_REVISIONS_TABLE} WHERE chunk_id IN (SELECT value FROM json_each(?))`,
      [JSON.stringify(chunks)],
    );
}
