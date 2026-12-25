import type { RecordKind, SqlDatabase } from '@orot/storage';

export const deletionMarkTables = [
  'source_deletion_tombstones',
  'agent_memory_removed_sources',
] as const;
export type DeletionMarkTable = (typeof deletionMarkTables)[number];

/** The first of the two steps of a deletion: the mark is there and the row is
 * not gone yet. With a kind the mark names only the record of that kind. */
export const markDeleted = (
  database: SqlDatabase,
  table: DeletionMarkTable,
  id: string,
  kind?: RecordKind,
) =>
  database.transaction(async tx => {
    if (kind) {
      await tx.execute(
        'INSERT OR IGNORE INTO typed_deletion_markers VALUES (?, ?, ?)',
        [table, id, kind],
      );
      await tx.execute(
        'INSERT OR IGNORE INTO typed_deletion_write_context VALUES (?, ?)',
        [table, id],
      );
      // An added kind is announced by writing the mark again.
      await tx.execute(`DELETE FROM ${table} WHERE source_id = ?`, [id]);
    }
    await tx.execute(`INSERT OR IGNORE INTO ${table} (source_id) VALUES (?)`, [
      id,
    ]);
    if (kind)
      await tx.execute(
        'DELETE FROM typed_deletion_write_context WHERE marker_table = ? AND source_id = ?',
        [table, id],
      );
  });
