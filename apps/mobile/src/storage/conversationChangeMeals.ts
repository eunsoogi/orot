import type { SqlExecutor } from '@orot/storage';

type Lines = Awaited<ReturnType<SqlExecutor['execute']>>['rows'];

/** The meals of these status lines that are removed. Their rows stay in the
 * table while they can come back, but no screen opens them. */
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
