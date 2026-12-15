import type { SqlExecutor } from '@orot/storage';

// A partial archive rewrite invalidates the former root without necessarily
// deleting it or marking each dependent artifact with a deletion tombstone.
export async function invalidatedSince(
  sql: SqlExecutor | undefined,
  mark?: number,
) {
  if (!sql) return;
  try {
    if (mark === undefined) {
      const { rows } = await sql.execute(
        'SELECT COALESCE(MAX(rowid), 0) AS mark FROM conversation_invalid_parents',
      );
      const value = rows[0]?.mark;
      return typeof value === 'number' && Number.isSafeInteger(value)
        ? value
        : undefined;
    }
    const { rows } = await sql.execute(
      'SELECT id FROM conversation_invalid_parents WHERE rowid > ?',
      [mark],
    );
    if (rows.some(row => typeof row.id !== 'string')) return;
    return new Set(rows.map(row => String(row.id)));
  } catch {
    // A prior store without the archive schema cannot provide an exact scope.
    return;
  }
}
