import type { SqlExecutor } from '@orot/storage';
import { retireReviewedMemoryVectors } from './reviewedMemoryVectorRetirement';
import { exactMemoryMarker } from './reviewedMemoryIdentity';
export { exactMemoryMarker } from './reviewedMemoryIdentity';

/** Record typed fences in the same transaction that removes source-linked memory.
 * The end of a write context marks the results over a health period (see
 * setupPeriodRecordMarks), which is slow to compile. A caller with many sources
 * ends all contexts with one statement (`together`). */
export async function writeAgentMemoryDeletionMarkers(
  transaction: SqlExecutor,
  removedSourceIdsToAdd: Set<string>,
  removedKinds: Map<string, readonly string[] | undefined>,
  together = false,
) {
  let changed = false;
  const open: string[] = [];
  for (const sourceId of removedSourceIdsToAdd) {
    // Read the legacy and typed state together, then write this source's kinds
    // in one step. Keep sources ordered: the insert below can trigger cascades.
    const { rows } = await transaction.execute(
      `SELECT
        EXISTS (SELECT 1 FROM agent_memory_removed_sources WHERE source_id = ?1) AS existing,
        EXISTS (SELECT 1 FROM typed_deletion_markers
          WHERE marker_table = 'agent_memory_removed_sources' AND source_id = ?1) AS typed`,
      [sourceId],
    );
    const existing = rows[0]?.existing === 1;
    // Old markers have unknown kinds and must never be narrowed retroactively.
    const kinds =
      existing && rows[0]?.typed !== 1
        ? ['*']
        : (removedKinds.get(sourceId) ?? ['*']);
    const inserted = await transaction.execute(
      `INSERT OR IGNORE INTO typed_deletion_markers
       SELECT 'agent_memory_removed_sources', ?, value FROM json_each(?)`,
      [sourceId, JSON.stringify(kinds)],
    );
    if (existing && (inserted.rowsAffected ?? 0) === 0) continue;
    changed = true;
    await transaction.execute(
      "INSERT OR IGNORE INTO typed_deletion_write_context VALUES ('agent_memory_removed_sources', ?)",
      [sourceId],
    );
    // Reinsert an existing fence so consumers observe an additional kind atomically.
    if (existing)
      await transaction.execute(
        'DELETE FROM agent_memory_removed_sources WHERE source_id = ?',
        [sourceId],
      );
    await transaction.execute(
      'INSERT OR IGNORE INTO agent_memory_removed_sources (source_id) VALUES (?)',
      [sourceId],
    );
    // A trigger can write the ID of an AI result again for a later source. That
    // write has no kind and must not run in this context.
    if (together && !sourceId.startsWith('generated-artifact:'))
      open.push(sourceId);
    else
      await transaction.execute(
        "DELETE FROM typed_deletion_write_context WHERE marker_table = 'agent_memory_removed_sources' AND source_id = ?",
        [sourceId],
      );
  }
  if (open.length)
    await transaction.execute(
      "DELETE FROM typed_deletion_write_context WHERE marker_table = 'agent_memory_removed_sources' AND source_id IN (SELECT value FROM json_each(?))",
      [JSON.stringify(open)],
    );
  return changed;
}

/** The source of this memory was removed. Its row stays for display only. */
export const withdrawnMemoryMarker =
  "marker_table = 'withdrawn_agent_memory' AND kind = 'reviewed_memory'";

/** Distinct from a source ID fence: another source with the same identifier is not retired. */
export async function isExactAgentMemoryRetired(tx: SqlExecutor, id: string) {
  return (
    (
      await tx.execute(
        `SELECT 1 FROM typed_deletion_markers WHERE ${exactMemoryMarker} AND source_id = ?`,
        [id],
      )
    ).rows.length !== 0
  );
}

export async function exactAgentMemoryDeletionRevision(tx: SqlExecutor) {
  return (
    await tx.execute(
      `SELECT source_id FROM typed_deletion_markers WHERE ${exactMemoryMarker} ORDER BY source_id`,
    )
  ).rows.map(row => row.source_id);
}

export async function withdrawnAgentMemoryIds(tx: SqlExecutor) {
  const { rows } = await tx.execute(
    `SELECT source_id FROM typed_deletion_markers WHERE ${withdrawnMemoryMarker}`,
  );
  return new Set(rows.map(row => row.source_id));
}

export async function writeAgentMemoryWithdrawal(tx: SqlExecutor, id: string) {
  await tx.execute(
    "INSERT INTO typed_deletion_markers (marker_table, source_id, kind) VALUES ('withdrawn_agent_memory', ?, 'reviewed_memory')",
    [id],
  );
}

export async function writeExactAgentMemoryDeletion(
  tx: SqlExecutor,
  id: string,
) {
  await tx.execute(
    "INSERT INTO typed_deletion_markers (marker_table, source_id, kind) VALUES ('saved_agent_memory', ?, 'reviewed_memory')",
    [id],
  );
  await retireReviewedMemoryVectors(tx, [id]);
}

/** Standalone indexes may be installed before Memory or after its deletion.
 * Reconcile existing typed markers once, within the index setup transaction. */
export async function reconcileReviewedMemoryVectorMarkers(tx: SqlExecutor) {
  const markers = await tx.execute(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='typed_deletion_markers'",
  );
  if (!markers.rows.length) return;
  const ids = (await exactAgentMemoryDeletionRevision(tx)).filter(
    (id): id is string => typeof id === 'string',
  );
  await retireReviewedMemoryVectors(tx, ids);
}
