import type { SqlExecutor } from '@orot/storage';

/** Return whether a table exists in the current SQLite schema. */
export async function hasStorageTable(
  tx: SqlExecutor,
  name: string,
): Promise<boolean> {
  return (
    (
      await tx.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
        [name],
      )
    ).rows.length > 0
  );
}
