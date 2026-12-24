import type { SqlExecutor } from './sql';
import { rebuildTables } from './tableRebuild';

/** A meal holds any number of photos. `typeof` matters: SQLite sorts text above every number. */
const MEAL_PHOTOS_DEFINITION =
  'id TEXT PRIMARY KEY NOT NULL, meal_id TEXT NOT NULL, ' +
  "ordinal INTEGER NOT NULL CHECK (typeof(ordinal) = 'integer' AND ordinal >= 0), " +
  'content_hash TEXT NOT NULL UNIQUE, asset_local_id TEXT UNIQUE, ' +
  'payload_json TEXT NOT NULL CHECK (json_valid(payload_json))';
/** Version 22 allowed five photos per meal through this trigger and an ordinal of 0 to 4. */
const RETIRED_LIMIT_TRIGGER = 'meal_photos_per_meal_limit';

/**
 * Meal tables, added by schema version 22 without touching existing rows.
 *
 * - `meal_entries` keeps the text summary of a meal (`payload_json`). Photo
 *   rows live apart so the summary, which later AI features may quote and
 *   fingerprint, never contains file identities and photo-only edits never
 *   change it. `deleted_at` marks a deletion that can still be undone; the row
 *   stays readable for saved-report lineage until the deletion is committed.
 * - `meal_photos` holds one row per protected photo file. The content hash and
 *   photo library identifier are unique, so the same picture cannot be
 *   registered twice; the keys are released only when a deletion is committed.
 * - `meal_photo_exclusions` remembers photos the person declined during day
 *   classification so they are not suggested again.
 * - `custom_foods` stores foods the person created or accepted from an AI
 *   estimate, unique by comparable name and serving.
 *
 * Everything is in the encrypted application database, so it follows the
 * database into device backup and is removed by the all-local-data wipe.
 */
export async function createMealTables(transaction: SqlExecutor): Promise<void> {
  await transaction.execute(
    'CREATE TABLE IF NOT EXISTS meal_entries (' +
      'id TEXT PRIMARY KEY NOT NULL, effective_at TEXT NOT NULL, local_date TEXT NOT NULL, ' +
      'ingested_at TEXT NOT NULL, deleted_at TEXT, ' +
      'payload_json TEXT NOT NULL CHECK (json_valid(payload_json)), ' +
      'menu_recognition_json TEXT CHECK (menu_recognition_json IS NULL OR json_valid(menu_recognition_json)))',
  );
  // Day screens list a local date in time order and skip pending deletions.
  await transaction.execute(
    'CREATE INDEX IF NOT EXISTS meal_entries_local_date_idx ON meal_entries (local_date, effective_at, id) WHERE deleted_at IS NULL',
  );
  await transaction.execute(`CREATE TABLE IF NOT EXISTS meal_photos (${MEAL_PHOTOS_DEFINITION})`);
  await transaction.execute(
    'CREATE INDEX IF NOT EXISTS meal_photos_meal_idx ON meal_photos (meal_id, ordinal)',
  );
  // A photo row can never outlive or precede its meal row.
  await transaction.execute(
    "CREATE TRIGGER IF NOT EXISTS meal_photos_require_meal BEFORE INSERT ON meal_photos WHEN NOT EXISTS (SELECT 1 FROM meal_entries WHERE id = NEW.meal_id) BEGIN SELECT RAISE(ABORT, 'Meal photo has no meal.'); END",
  );
  await transaction.execute(
    'CREATE TRIGGER IF NOT EXISTS meal_entries_delete_photos AFTER DELETE ON meal_entries BEGIN DELETE FROM meal_photos WHERE meal_id = OLD.id; END',
  );
  await transaction.execute(
    'CREATE TABLE IF NOT EXISTS meal_photo_exclusions (' +
      'content_hash TEXT, asset_local_id TEXT, local_date TEXT NOT NULL, excluded_at TEXT NOT NULL, ' +
      'CHECK (content_hash IS NOT NULL OR asset_local_id IS NOT NULL))',
  );
  await transaction.execute(
    'CREATE UNIQUE INDEX IF NOT EXISTS meal_photo_exclusions_asset_idx ON meal_photo_exclusions (asset_local_id) WHERE asset_local_id IS NOT NULL',
  );
  await transaction.execute(
    'CREATE UNIQUE INDEX IF NOT EXISTS meal_photo_exclusions_hash_idx ON meal_photo_exclusions (content_hash) WHERE content_hash IS NOT NULL',
  );
  await transaction.execute(
    'CREATE TABLE IF NOT EXISTS custom_foods (' +
      'id TEXT PRIMARY KEY NOT NULL, normalized_name TEXT NOT NULL, serving_key TEXT NOT NULL, ' +
      'updated_at TEXT NOT NULL, last_used_at TEXT, ' +
      'payload_json TEXT NOT NULL CHECK (json_valid(payload_json)), ' +
      'UNIQUE (normalized_name, serving_key))',
  );
}

/**
 * Version 23 lifts the five-photo limit of a version 22 database. Photo ids, order, hashes and
 * payloads are copied unchanged: the launch cleanup deletes files whose row is gone, so losing a
 * row here would lose the photo. A database created without the limit is left alone.
 */
export async function removeMealPhotoLimit(transaction: SqlExecutor): Promise<void> {
  const limited = await transaction.execute(
    "SELECT 1 FROM sqlite_master WHERE (type = 'trigger' AND name = ?) OR (type = 'table' AND name = 'meal_photos' AND sql LIKE '%ordinal BETWEEN 0 AND 4%')",
    [RETIRED_LIMIT_TRIGGER],
  );
  if (!limited.rows.length) return;
  await rebuildTables(
    transaction,
    [
      {
        table: 'meal_photos',
        definition: MEAL_PHOTOS_DEFINITION,
        columns: ['id', 'meal_id', 'ordinal', 'content_hash', 'asset_local_id', 'payload_json'],
      },
    ],
    '_v23',
    [RETIRED_LIMIT_TRIGGER],
  );
}

/** Removes every meal, photo row, exclusion and custom food for the all-local-data wipe.
 * Photo files are removed by the native file store when it reconciles against these rows. */
export async function clearMealTables(transaction: SqlExecutor): Promise<void> {
  const present = await transaction.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meal_entries'",
  );
  if (!present.rows.length) return;
  await transaction.execute('DELETE FROM meal_photos');
  await transaction.execute('DELETE FROM meal_entries');
  await transaction.execute('DELETE FROM meal_photo_exclusions');
  await transaction.execute('DELETE FROM custom_foods');
}
