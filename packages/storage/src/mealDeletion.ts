import type { SqlDatabase, SqlExecutor } from './sql';
import { MealNotFoundError } from './mealRecords';

/** The caller owns the transaction and exact row admission. Both current deletes
 * and old marked rows release exclusions only with final row deletion. */
async function remove(
  transaction: SqlExecutor,
  where: string,
  parameters: string[],
  expectedCount?: number,
): Promise<string[]> {
  const photos = await transaction.execute(
    `SELECT p.id FROM meal_photos p JOIN meal_entries m ON m.id = p.meal_id WHERE ${where} ORDER BY p.id`,
    parameters,
  );
  const photoIds = photos.rows.map((row) => String(row.id));
  // Launch reads run beside this. A write that changes no row still retires them.
  const marked = await transaction.execute(
    `SELECT 1 FROM meal_entries m WHERE ${where} LIMIT 1`,
    parameters,
  );
  if (!marked.rows.length) return [];
  // An older classification exclusion can survive a later manual registration.
  // Release only when the exact meal is permanently removed.
  await transaction.execute(
    `WITH removing AS (
      SELECT p.id, p.asset_local_id, p.content_hash, m.ingested_at
      FROM meal_photos p JOIN meal_entries m ON m.id = p.meal_id
      WHERE ${where}
    )
    DELETE FROM meal_photo_exclusions AS excluded
    WHERE EXISTS (
      SELECT 1 FROM removing p WHERE (p.asset_local_id = excluded.asset_local_id OR p.content_hash = excluded.content_hash)
        AND julianday(excluded.excluded_at) < julianday(p.ingested_at)
    )
    AND NOT EXISTS (
      SELECT 1 FROM meal_photos p WHERE (p.asset_local_id = excluded.asset_local_id OR p.content_hash = excluded.content_hash)
        AND p.id NOT IN (SELECT id FROM removing)
    )`,
    parameters,
  );
  // The delete trigger removes the meal's photo rows in this same transaction.
  const removed = await transaction.execute(
    `DELETE FROM meal_entries WHERE ${where.replaceAll('m.', '')}`,
    parameters,
  );
  if (expectedCount !== undefined && removed.rowsAffected !== expectedCount)
    throw new MealNotFoundError();
  return photoIds;
}

export function deleteMealRows(transaction: SqlExecutor, ids: readonly string[]) {
  return remove(
    transaction,
    'm.deleted_at IS NULL AND m.id IN (SELECT value FROM json_each(?))',
    [JSON.stringify(ids)],
    ids.length,
  );
}

/** The in-conversation deletion retains its rows during the existing restoration window. */
export async function markMealDeleted(
  executor: SqlExecutor,
  mealId: string,
  deletedAt: string,
): Promise<void> {
  const result = await executor.execute(
    'UPDATE meal_entries SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL',
    [deletedAt, mealId],
  );
  if (result.rowsAffected === 0) throw new MealNotFoundError();
}

export async function undoMealDeletion(executor: SqlExecutor, mealId: string): Promise<void> {
  const result = await executor.execute(
    'UPDATE meal_entries SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL',
    [mealId],
  );
  if (result.rowsAffected === 0) throw new MealNotFoundError();
}

/** Startup owns protection for old rows; timestamps do not defer final deletion. */
export async function finalizeLegacyMealDeletions(
  database: SqlDatabase,
  verify: () => void,
  retained?: (transaction: SqlExecutor) => Promise<readonly string[]>,
): Promise<void> {
  verify();
  const marked = await database.execute(
    'SELECT 1 FROM meal_entries WHERE deleted_at IS NOT NULL LIMIT 1',
  );
  verify();
  if (!marked.rows.length) return;
  await database.transaction(async (transaction) => {
    verify();
    const held = (await retained?.(transaction)) ?? [];
    verify();
    await remove(
      transaction,
      'm.deleted_at IS NOT NULL AND m.id NOT IN (SELECT value FROM json_each(?))',
      [JSON.stringify(held)],
    );
    verify();
  });
}
