import type { SqlExecutor } from '@orot/storage';

type Lines = Awaited<ReturnType<SqlExecutor['execute']>>['rows'];

/** Meals that Diet marked as deleted cannot be opened from a status line. */
export async function removedMeals(sql: SqlExecutor, lines: Lines) {
  const ids = lines.flatMap(({ item_kind, item_id }) =>
    item_kind === 'meal' && item_id !== null ? [item_id] : [],
  );
  if (!ids.length) return new Set();
  const { rows } = await sql.execute(
    'SELECT id FROM meal_entries WHERE deleted_at IS NOT NULL AND id IN (SELECT value FROM json_each(?))',
    [JSON.stringify(ids)],
  );
  return new Set(rows.map(({ id }) => id));
}
