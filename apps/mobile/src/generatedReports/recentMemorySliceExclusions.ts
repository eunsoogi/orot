import type { SqlExecutor } from '@orot/storage';
import { exactMemoryMarker } from '../storage/agentMemoryDeletionMarkers';
import { BoundReadWitnessUnavailable } from '../storage/boundReadResultWitness';

export const supersessionId =
  "CASE WHEN json_valid(payload_json) THEN json_extract(payload_json,'$.supersedesId') END";
export const supersessionIndex =
  'transcript_segments_recent_memory_superseded_idx';

/** One exact exclusion proof for every bounded index slot on this transaction. */
export async function readSliceExclusions(
  tx: SqlExecutor,
  candidates: readonly { id: string }[],
  hasQuarantine: boolean,
) {
  const excludedById = new Map<string, boolean>();
  if (!candidates.length) return excludedById;
  const { rows } = await tx.execute(
    'SELECT candidate.value AS id, ' +
      'EXISTS(SELECT 1 FROM agent_memory_removed_sources WHERE source_id=candidate.value)' +
      ` OR EXISTS(SELECT 1 FROM typed_deletion_markers WHERE ${exactMemoryMarker} AND source_id=candidate.value)` +
      (hasQuarantine
        ? ' OR EXISTS(SELECT 1 FROM memory_parent_quarantine WHERE memory_id=candidate.value)'
        : '') +
      ' OR EXISTS(SELECT 1 FROM transcript_segments INDEXED BY ' +
      supersessionIndex +
      ' WHERE ' +
      supersessionId +
      '=candidate.value AND ' +
      supersessionId +
      ' IS NOT NULL) AS excluded FROM json_each(?) candidate',
    [JSON.stringify(candidates.map(({ id }) => id))],
  );
  for (const row of rows) {
    if (
      typeof row.id !== 'string' ||
      excludedById.has(row.id) ||
      (row.excluded !== 0 && row.excluded !== 1)
    )
      throw new BoundReadWitnessUnavailable();
    excludedById.set(row.id, row.excluded === 1);
  }
  if (excludedById.size !== candidates.length)
    throw new BoundReadWitnessUnavailable();
  return excludedById;
}
