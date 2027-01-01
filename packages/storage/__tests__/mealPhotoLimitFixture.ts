import { insertMeal, runMigrations } from '../src';
import { openSqliteTestDatabase } from './sqliteTestDatabase';
import { createdAt, hash, mealWith, photo } from './mealStorageSupport';

/** The photo table exactly as version 22 created it. */
const VERSION_22_PHOTOS = [
  'DROP TABLE meal_photos',
  'CREATE TABLE IF NOT EXISTS meal_photos (id TEXT PRIMARY KEY NOT NULL, meal_id TEXT NOT NULL, ordinal INTEGER NOT NULL CHECK (ordinal BETWEEN 0 AND 4), content_hash TEXT NOT NULL UNIQUE, asset_local_id TEXT UNIQUE, payload_json TEXT NOT NULL CHECK (json_valid(payload_json)))',
  'CREATE INDEX IF NOT EXISTS meal_photos_meal_idx ON meal_photos (meal_id, ordinal)',
  "CREATE TRIGGER IF NOT EXISTS meal_photos_require_meal BEFORE INSERT ON meal_photos WHEN NOT EXISTS (SELECT 1 FROM meal_entries WHERE id = NEW.meal_id) BEGIN SELECT RAISE(ABORT, 'Meal photo has no meal.'); END",
  "CREATE TRIGGER IF NOT EXISTS meal_photos_per_meal_limit BEFORE INSERT ON meal_photos WHEN (SELECT count(*) FROM meal_photos WHERE meal_id = NEW.meal_id) >= 5 BEGIN SELECT RAISE(ABORT, 'A meal holds at most five photos.'); END",
  'PRAGMA user_version = 22',
];

/** A distinct made-up content hash for each number. */
export const numberedHash = (value: number) => `sha256:${value.toString(16).padStart(64, '0')}`;

/**
 * A synthetic version 22 database: a meal of one photo, one of five, and one of two whose
 * deletion is marked by the older version. The app adds its own triggers to the file; the last one stands
 * for a leftover that refers to a missing table, which must not stop the upgrade.
 */
export async function openVersion22MealDatabase(path: string) {
  const fixture = openSqliteTestDatabase(path);
  const { database } = fixture;
  await runMigrations(database);
  for (const statement of VERSION_22_PHOTOS) await database.execute(statement);
  const meals = {
    five: [0, 1, 2, 3, 4].map((order) => photo('five', order, hash(String(order)))),
    one: [photo('one', 0, hash('a'), { assetLocalId: 'asset-one', timeSource: 'asset' })],
    deleted: [photo('deleted', 0, hash('b')), photo('deleted', 1, hash('c'))],
  };
  for (const [id, photos] of Object.entries(meals))
    await insertMeal(database, mealWith(id, photos), photos);
  await database.execute('UPDATE meal_entries SET deleted_at = ? WHERE id = ?', [
    createdAt,
    'deleted',
  ]);
  await database.execute(
    'CREATE TRIGGER app_owned_meal_change AFTER UPDATE ON meal_entries BEGIN DELETE FROM meal_photo_exclusions WHERE content_hash = OLD.id; END',
  );
  await database.execute(
    'CREATE TRIGGER app_owned_leftover AFTER DELETE ON custom_foods BEGIN DELETE FROM missing_table WHERE id = OLD.id; END',
  );
  // `addMealPhotos` sets the meal and the order itself.
  return { ...fixture, sixth: photo('five', 0, hash('d')) };
}
