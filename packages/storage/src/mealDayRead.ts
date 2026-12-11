import { MealEntrySchema, MealMenuRecognitionSchema, MealPhotoSchema } from '@orot/domain';
import type { StoredMeal } from './mealRecords';
import type { SqlExecutor } from './sql';

/** Read the selected day, ordered photos and week indicators from one SQLite
 * snapshot. The metadata row also survives an empty day; pending deletions
 * never count towards the day, week, or the first-use indicator. */
export async function readMealDay(
  executor: SqlExecutor,
  date: string,
  fromInclusive: string,
  toInclusive: string,
) {
  const { rows } = await executor.execute(
    `SELECT m.id, m.payload_json, m.menu_recognition_json, m.deleted_at,
      d.any_meal, d.dates,
      (SELECT json_group_array(json_array(id, meal_id, ordinal, payload_json)) FROM (
        SELECT id, meal_id, ordinal, payload_json FROM meal_photos WHERE meal_id = m.id ORDER BY ordinal
      )) AS photos
    FROM (SELECT EXISTS(SELECT 1 FROM meal_entries WHERE deleted_at IS NULL) AS any_meal,
      (SELECT json_group_array(local_date) FROM (
        SELECT DISTINCT local_date FROM meal_entries
        WHERE deleted_at IS NULL AND local_date BETWEEN ? AND ? ORDER BY local_date
      )) AS dates) d LEFT JOIN meal_entries m
      ON m.local_date = ? AND m.deleted_at IS NULL
    ORDER BY m.effective_at, m.id`,
    [fromInclusive, toInclusive, date],
  );
  const first = rows[0]!;
  const meals = rows
    .filter((row) => row.id !== null)
    .map((row): StoredMeal => {
      const meal = MealEntrySchema.parse(JSON.parse(String(row.payload_json)));
      if (meal.id !== row.id) throw new Error('Meal identity is inconsistent.');
      const photos = (JSON.parse(String(row.photos)) as unknown[][]).map(
        ([id, parent, ordinal, json]) => {
          const photo = MealPhotoSchema.parse(JSON.parse(String(json)));
          // Each nested payload must agree with its own SQL row and selected parent.
          if (
            photo.id !== id ||
            photo.mealId !== parent ||
            parent !== row.id ||
            photo.order !== ordinal
          )
            throw new Error('Meal photo identity is inconsistent.');
          return photo;
        },
      );
      return {
        meal,
        photos,
        deletedAt: null,
        menuRecognition:
          typeof row.menu_recognition_json === 'string'
            ? MealMenuRecognitionSchema.parse(JSON.parse(row.menu_recognition_json))
            : null,
      };
    });
  return {
    meals,
    hasAnyMeal: Number(first.any_meal) === 1,
    datesWithMeals: JSON.parse(String(first.dates)) as string[],
  };
}
