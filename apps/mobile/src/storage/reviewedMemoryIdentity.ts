import type { SqlExecutor } from '@orot/storage';
import type { LocalEmbeddingWrite } from '@orot/rag';
import { isAgentMemoryProvenance } from '@orot/agent-memory';
import { localEvidenceSearchChunkId } from '../aiFeatures/integration/evidenceSearchChunkProjection';

/** Exact saved-memory retirement is not a raw-source deletion marker. */
export const exactMemoryMarker =
  "marker_table = 'saved_agent_memory' AND kind = 'reviewed_memory'";

/** Use the same stable, typed encrypted-index identity as memory evidence. */
export function reviewedMemoryChunkId(id: string): string {
  return localEvidenceSearchChunkId({
    sourceKind: 'reviewed_memory',
    sourceId: id,
    evidenceId: id,
  });
}

/** Selected markers also guard a retained candidate if legacy cleanup has not
 * completed. Standalone index owners can exist without the Memory schema. */
export async function selectedRetiredReviewedMemoryIds(
  tx: SqlExecutor,
  ids: readonly string[],
): Promise<ReadonlySet<string>> {
  if (!ids.length) return new Set();
  const { rows: tables } = await tx.execute(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='typed_deletion_markers'",
  );
  if (!tables.length) return new Set();
  const { rows } = await tx.execute(
    `SELECT source_id FROM typed_deletion_markers WHERE ${exactMemoryMarker} AND source_id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify([...new Set(ids)])],
  );
  return new Set(
    rows.flatMap(row =>
      typeof row.source_id === 'string' ? [row.source_id] : [],
    ),
  );
}

/** The projected Memory chunk retains raw provenance aliases. Resolve a
 * colliding alias from its exact, still-present canonical owner's typed
 * provenance, not by treating every raw alias as a Memory identity. */
export async function hasIndependentReviewedMemoryAlias(
  tx: SqlExecutor,
  entry: LocalEmbeddingWrite,
  alias: string,
): Promise<boolean> {
  const owner = entry.sourceReferences?.find(
    ref =>
      ref.kind === 'evidence_span' &&
      entry.sourceRecordIds.includes(ref.id) &&
      entry.chunkId === reviewedMemoryChunkId(ref.id),
  );
  if (!owner || owner.id === alias) return false;
  const { rows } = await tx.execute(
    `SELECT CASE WHEN json_valid(record_json) THEN CASE
       WHEN json_type(record_json,'$.meta.provenance') = 'object' AND json_extract(record_json,'$.id') = id
       THEN json_extract(record_json,'$.meta.provenance') END END AS provenance
     FROM agent_memory_records
     WHERE id = ? AND NOT EXISTS (SELECT 1 FROM typed_deletion_markers WHERE ${exactMemoryMarker} AND source_id = ?)`,
    [owner.id, owner.id],
  );
  const raw = rows[0]?.provenance;
  if (typeof raw !== 'string') return false;
  const provenance: unknown = JSON.parse(raw);
  if (!isAgentMemoryProvenance(provenance)) return false;
  const references = provenance.sourceReferences?.filter(
    ref => ref.id === alias,
  );
  return (
    provenance.sourceIds.includes(alias) &&
    references?.length === 1 &&
    references[0]?.kind !== 'reviewed_memory'
  );
}
