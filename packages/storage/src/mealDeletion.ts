import type { SqlDatabase, SqlExecutor } from './sql';
import { MealNotFoundError } from './mealRecords';

/**
 * Meal deletion in two steps, like document deletion: mark, then commit.
 *
 * A marked meal disappears from day lists but its rows stay, so an undo
 * restores it unchanged and a saved daily report that cites it keeps showing
 * until the deletion is final. Committing removes the meal and photo rows in
 * one transaction, which also releases the duplicate-prevention keys, and
 * returns the photo ids whose protected files the native store then deletes.
 */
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

async function commit(database: SqlDatabase, where: string, parameters: string[]) {
  let photoIds: string[] = [];
  await database.transaction(async (transaction) => {
    const photos = await transaction.execute(
      `SELECT p.id FROM meal_photos p JOIN meal_entries m ON m.id = p.meal_id WHERE m.deleted_at IS NOT NULL AND ${where} ORDER BY p.id`,
      parameters,
    );
    photoIds = photos.rows.map((row) => String(row.id));
    // Launch reads run beside this. A write that changes no row still retires them.
    const marked = await transaction.execute(
      `SELECT 1 FROM meal_entries m WHERE m.deleted_at IS NOT NULL AND ${where} LIMIT 1`,
      parameters,
    );
    if (!marked.rows.length) return;
    // An older classification exclusion can survive a later manual registration.
    // Release it only with the final deletion, never while Undo can still restore a meal.
    await transaction.execute(
      `WITH removing AS (
        SELECT p.id, p.asset_local_id, p.content_hash, m.ingested_at
        FROM meal_photos p JOIN meal_entries m ON m.id = p.meal_id
        WHERE m.deleted_at IS NOT NULL AND ${where}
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
    await transaction.execute(
      `DELETE FROM meal_entries WHERE deleted_at IS NOT NULL AND ${where.replaceAll('m.', '')}`,
      parameters,
    );
  });
  return photoIds;
}

/** Makes one marked deletion final. Returns photo ids whose files must be removed. */
export function commitMealDeletion(database: SqlDatabase, mealId: string): Promise<string[]> {
  return commit(database, 'm.id = ?', [mealId]);
}

/**
 * Makes final every deletion marked at or before `markedAtOrBefore`. Used when
 * the undo period ends and at launch, when no undo control can still exist.
 */
export function commitMealDeletionsMarkedBefore(
  database: SqlDatabase,
  markedAtOrBefore: string,
  /** Meals that another owner can still bring back. They stay marked. */
  held: readonly string[] = [],
): Promise<string[]> {
  return commit(database, 'm.deleted_at <= ? AND m.id NOT IN (SELECT value FROM json_each(?))', [
    markedAtOrBefore,
    JSON.stringify(held),
  ]);
}
