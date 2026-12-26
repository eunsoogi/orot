import type { SqlExecutor } from '@orot/storage';

/** Whether every named table and trigger exists, asked with a read only. */
export async function schemaInstalled(
  tx: SqlExecutor,
  names: readonly string[],
) {
  const found = await tx.execute(
    `SELECT name FROM sqlite_master WHERE type IN ('table','trigger') AND name IN (${names.map(() => '?').join(',')})`,
    [...names],
  );
  return found.rows.length === names.length;
}

export const hasTable = async (sql: SqlExecutor, name: string) =>
  (
    await sql.execute(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
      [name],
    )
  ).rows.length > 0;
