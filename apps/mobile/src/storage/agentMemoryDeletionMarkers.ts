import type { SqlExecutor } from '@orot/storage';

/** Record typed fences in the same transaction that removes source-linked memory. */
export async function writeAgentMemoryDeletionMarkers(
  transaction: SqlExecutor,
  removedSourceIdsToAdd: Set<string>,
  removedKinds: Map<string, readonly string[] | undefined>,
) {
  let changed = false;
  for (const sourceId of removedSourceIdsToAdd) {
    // Old markers have unknown kinds and must never be narrowed retroactively.
    const existing = await transaction.execute(
      'SELECT source_id FROM agent_memory_removed_sources WHERE source_id = ?',
      [sourceId],
    );
    const typed = await transaction.execute(
      "SELECT kind FROM typed_deletion_markers WHERE marker_table = 'agent_memory_removed_sources' AND source_id = ? LIMIT 1",
      [sourceId],
    );
    const kinds =
      existing.rows.length && !typed.rows.length
        ? ['*']
        : (removedKinds.get(sourceId) ?? ['*']);
    let addedKind = false;
    for (const kind of kinds) {
      const inserted = await transaction.execute(
        "INSERT OR IGNORE INTO typed_deletion_markers VALUES ('agent_memory_removed_sources', ?, ?)",
        [sourceId, kind],
      );
      addedKind = (inserted.rowsAffected ?? 0) > 0 || addedKind;
    }
    if (existing.rows.length && !addedKind) continue;
    changed = true;
    await transaction.execute(
      "INSERT OR IGNORE INTO typed_deletion_write_context VALUES ('agent_memory_removed_sources', ?)",
      [sourceId],
    );
    // Reinsert an existing fence so consumers observe an additional kind atomically.
    if (existing.rows.length)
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

export async function writeExactAgentMemoryDeletion(
  tx: SqlExecutor,
  id: string,
) {
  await tx.execute(
    "INSERT INTO typed_deletion_markers (marker_table, source_id, kind) VALUES ('saved_agent_memory', ?, 'reviewed_memory')",
    [id],
  );
}
