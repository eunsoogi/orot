import type { SqlExecutor } from '@orot/storage';
import type { MealPhotoNative } from './mealPhotoNative';

/** Only committed, unowned photo IDs can leave the protected native store. */
export async function discardUnownedMealPhotos(
  database: SqlExecutor,
  native: Pick<MealPhotoNative, 'discardPhotos'>,
  ids: readonly string[],
  current: () => boolean,
) {
  if (!ids.length || !current()) return;
  const { rows } = await database.execute(
    'SELECT id FROM meal_photos WHERE id IN (SELECT value FROM json_each(?))',
    [JSON.stringify(ids)],
  );
  const owned = new Set(rows.map(row => row.id));
  const removed = ids.filter(id => !owned.has(id));
  if (removed.length && current()) await native.discardPhotos(removed);
}
