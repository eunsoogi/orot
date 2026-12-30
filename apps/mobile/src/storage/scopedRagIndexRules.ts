import type { SqlExecutor } from '@orot/storage';
import {
  EMBEDDINGS_TABLE,
  EMBEDDING_SOURCES_TABLE,
  hasExactEmbeddingSchema,
  REMOVED_CHUNKS_TABLE,
  REMOVED_SOURCES_TABLE,
} from './ragEmbeddingSchemaShape';
import { EMBEDDING_MODELS_TABLE } from './ragEmbeddingModel';
import {
  VECTOR_REVISIONS_TABLE,
  hasExactVectorRevisionSchema,
} from './ragVectorStoreRevision';

/** Only canonical derived ranking cache rows, never the source/chunk removal fences.
 * A caller may declare these independent of its actual raw source read. */
export const scopedIndependentRagIndexTables = [
  EMBEDDING_MODELS_TABLE,
  EMBEDDING_SOURCES_TABLE,
  EMBEDDINGS_TABLE,
  VECTOR_REVISIONS_TABLE,
] as const;

export function isRagRemovalFence(table: string) {
  return table === REMOVED_CHUNKS_TABLE || table === REMOVED_SOURCES_TABLE;
}

export function isScopedRagIndexTable(table: string) {
  return scopedIndependentRagIndexTables.some(name => name === table);
}

/** No authority comes from a table name. Prove the already installed stock
 * vector/source map and revision definitions on the actual scope's transaction. */
export async function provedScopedRagIndexTables(tx: SqlExecutor) {
  if (!(await hasExactEmbeddingSchema(tx))) return [];
  return (await hasExactVectorRevisionSchema(tx))
    ? scopedIndependentRagIndexTables
    : [];
}
