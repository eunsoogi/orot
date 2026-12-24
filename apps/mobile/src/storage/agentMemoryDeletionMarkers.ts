import type { SqlExecutor } from '@orot/storage';

/** Record typed fences in the same transaction that removes source-linked memory. */
export async function writeAgentMemoryDeletionMarkers(
  transaction: SqlExecutor,
  removedSourceIdsToAdd: Set<string>,
  removedKinds: Map<string, readonly string[] | undefined>,
) {
  let changed = false;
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
    await transaction.execute(
      "DELETE FROM typed_deletion_write_context WHERE marker_table = 'agent_memory_removed_sources' AND source_id = ?",
      [sourceId],
    );
  }
  return changed;
}

export const exactMemoryMarker =
  "marker_table = 'saved_agent_memory' AND kind = 'reviewed_memory'";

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

/** Memories whose row outlives their use: the person deleted the memory, or its
 * source was removed. A read may run before the marker schema exists. */
export async function unusableAgentMemoryIds(tx: SqlExecutor) {
  const { rows } = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'typed_deletion_markers'",
  );
  if (!rows.length) return new Set<unknown>();
  return new Set<unknown>([
    ...(await exactAgentMemoryDeletionRevision(tx)),
    ...(await withdrawnAgentMemoryIds(tx)),
  ]);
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
}
