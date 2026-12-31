import {
  MealEntrySchema,
  MealMenuRecognitionSchema,
  MealPhotoSchema,
  mealLocalDate,
  type MealEntry,
  type MealMenuRecognition,
  type MealPhoto,
} from '@orot/domain';
import type { SqlDatabase, SqlExecutor, SqlValue } from './sql';

/**
 * Meal reads and writes. Every write validates the domain contract before it
 * reaches SQLite, and a meal with its photos is written in one transaction:
 * the native file store saves the protected files first, then this commit makes
 * them owned; files without a committed row are removed by reconciliation.
 */
export interface StoredMeal {
  readonly meal: MealEntry;
  readonly photos: readonly MealPhoto[];
  readonly menuRecognition: MealMenuRecognition | null;
  /** Set while a deletion can still be undone. */
  readonly deletedAt: string | null;
}

export class MealPhotoAlreadyRegisteredError extends Error {
  constructor(
    readonly mealId: string,
    /** True when the owning meal is deleted but its deletion can still be undone. */
    readonly pendingDeletion: boolean,
  ) {
    super('This photo is already registered.');
    this.name = 'MealPhotoAlreadyRegisteredError';
  }
}

export class MealNotFoundError extends Error {
  constructor() {
    super('The meal does not exist.');
    this.name = 'MealNotFoundError';
  }
}

function mealParameters(meal: MealEntry): SqlValue[] {
  const parsed = MealEntrySchema.parse(meal);
  return [
    parsed.occurredAt,
    mealLocalDate(parsed.occurredAt, parsed.utcOffsetMinutes),
    JSON.stringify(parsed),
    parsed.id,
  ];
}

/** Rejects photos already owned by any meal, including one whose deletion is pending. */
export async function assertMealPhotosUnregistered(
  executor: SqlExecutor,
  photos: readonly Pick<MealPhoto, 'contentHash' | 'assetLocalId'>[],
): Promise<void> {
  const hashes = photos.map((photo) => photo.contentHash);
  const assets = photos.flatMap((photo) => (photo.assetLocalId ? [photo.assetLocalId] : []));
  if (new Set(hashes).size !== hashes.length || new Set(assets).size !== assets.length)
    throw new Error('One meal save cannot contain the same photo twice.');
  const existing = await executor.execute(
    'SELECT p.meal_id, m.deleted_at FROM meal_photos p JOIN meal_entries m ON m.id = p.meal_id ' +
      'WHERE p.content_hash IN (SELECT value FROM json_each(?)) OR p.asset_local_id IN (SELECT value FROM json_each(?)) LIMIT 1',
    [JSON.stringify(hashes), JSON.stringify(assets)],
  );
  const row = existing.rows[0];
  if (row) throw new MealPhotoAlreadyRegisteredError(String(row.meal_id), row.deleted_at !== null);
}

export async function insertMealPhotoRows(
  executor: SqlExecutor,
  photos: readonly MealPhoto[],
): Promise<void> {
  for (const photo of photos) {
    const parsed = MealPhotoSchema.parse(photo);
    await executor.execute(
      'INSERT INTO meal_photos (id, meal_id, ordinal, content_hash, asset_local_id, payload_json) VALUES (?, ?, ?, ?, ?, ?)',
      [
        parsed.id,
        parsed.mealId,
        parsed.order,
        parsed.contentHash,
        parsed.assetLocalId,
        JSON.stringify(parsed),
      ],
    );
  }
}

/** Saves a new meal with its photos, at least one, or nothing at all. */
export async function insertMeal(
  database: SqlDatabase,
  meal: MealEntry,
  photos: readonly MealPhoto[],
): Promise<void> {
  if (photos.length < 1) throw new RangeError('A meal has at least one photo.');
  if (photos.some((photo, index) => photo.mealId !== meal.id || photo.order !== index))
    throw new Error('Photos must belong to the meal in display order.');
  const [occurredAt, localDate, payload, id] = mealParameters(meal);
  await database.transaction(async (transaction) => {
    await assertMealPhotosUnregistered(transaction, photos);
    await transaction.execute(
      'INSERT INTO meal_entries (id, effective_at, local_date, ingested_at, payload_json) VALUES (?, ?, ?, ?, ?)',
      [id!, occurredAt!, localDate!, meal.createdAt, payload!],
    );
    await insertMealPhotoRows(transaction, photos);
  });
}

/** Replaces the summary of a visible meal. Photos and deletion state are unchanged. */
export async function updateMeal(executor: SqlExecutor, meal: MealEntry): Promise<void> {
  const result = await executor.execute(
    'UPDATE meal_entries SET effective_at = ?, local_date = ?, payload_json = ? WHERE id = ? AND deleted_at IS NULL',
    mealParameters(meal),
  );
  if (result.rowsAffected === 0) throw new MealNotFoundError();
}

/** Records the last AI menu lookup state outside the meal summary. */
export async function setMealMenuRecognition(
  executor: SqlExecutor,
  mealId: string,
  state: MealMenuRecognition | null,
): Promise<void> {
  const value = state === null ? null : JSON.stringify(MealMenuRecognitionSchema.parse(state));
  const result = await executor.execute(
    'UPDATE meal_entries SET menu_recognition_json = ? WHERE id = ? AND deleted_at IS NULL',
    [value, mealId],
  );
  if (result.rowsAffected === 0) throw new MealNotFoundError();
}

/**
 * Launch cleanup for AI menu lookups. A `running` state can only survive when the
 * app stopped mid-lookup; it returns to "no state" and is never resumed, so no
 * photo is sent again without a new request. Meals whose deletion is pending are
 * cleared too, so an undo never brings back a stale `running` state.
 */
export async function clearInterruptedMealMenuRecognitions(executor: SqlExecutor): Promise<number> {
  const interrupted = "json_extract(menu_recognition_json, '$.status') = 'running'";
  // Launch reads run beside this. A write that changes no row still retires them.
  const found = await executor.execute(`SELECT 1 FROM meal_entries WHERE ${interrupted} LIMIT 1`);
  if (!found.rows.length) return 0;
  const result = await executor.execute(
    `UPDATE meal_entries SET menu_recognition_json = NULL WHERE ${interrupted}`,
  );
  return result.rowsAffected ?? 0;
}

async function photosFor(executor: SqlExecutor, mealIds: readonly string[]) {
  const rows = await executor.execute(
    'SELECT meal_id, payload_json FROM meal_photos WHERE meal_id IN (SELECT value FROM json_each(?)) ORDER BY meal_id, ordinal',
    [JSON.stringify(mealIds)],
  );
  const byMeal = new Map<string, MealPhoto[]>();
  for (const row of rows.rows) {
    const photo = MealPhotoSchema.parse(JSON.parse(String(row.payload_json)));
    byMeal.set(photo.mealId, [...(byMeal.get(photo.mealId) ?? []), photo]);
  }
  return byMeal;
}

async function storedMeals(executor: SqlExecutor, where: string, parameters: SqlValue[]) {
  const rows = await executor.execute(
    `SELECT payload_json, menu_recognition_json, deleted_at FROM meal_entries WHERE ${where} ORDER BY effective_at, id`,
    parameters,
  );
  const meals = rows.rows.map((row) => ({
    meal: MealEntrySchema.parse(JSON.parse(String(row.payload_json))),
    menuRecognition:
      typeof row.menu_recognition_json === 'string'
        ? MealMenuRecognitionSchema.parse(JSON.parse(row.menu_recognition_json))
        : null,
    deletedAt: typeof row.deleted_at === 'string' ? row.deleted_at : null,
  }));
  const photos = await photosFor(
    executor,
    meals.map((item) => item.meal.id),
  );
  return meals.map((item): StoredMeal => ({ ...item, photos: photos.get(item.meal.id) ?? [] }));
}

/** Visible meals of one local day, always in time order regardless of slot. */
export function listMealsForLocalDate(executor: SqlExecutor, localDate: string) {
  return storedMeals(executor, 'local_date = ? AND deleted_at IS NULL', [localDate]);
}

/** One meal; a meal whose deletion is pending is returned only when asked for. */
export async function readMeal(
  executor: SqlExecutor,
  mealId: string,
  options: { readonly includePendingDeletion?: boolean } = {},
): Promise<StoredMeal | null> {
  const where = options.includePendingDeletion ? 'id = ?' : 'id = ? AND deleted_at IS NULL';
  return (await storedMeals(executor, where, [mealId]))[0] ?? null;
}

/** Local days in a range that have at least one visible meal, for the week strip. */
export async function listMealLocalDates(
  executor: SqlExecutor,
  fromInclusive: string,
  toInclusive: string,
): Promise<string[]> {
  const rows = await executor.execute(
    'SELECT DISTINCT local_date FROM meal_entries WHERE deleted_at IS NULL AND local_date BETWEEN ? AND ? ORDER BY local_date',
    [fromInclusive, toInclusive],
  );
  return rows.rows.map((row) => String(row.local_date));
}

/** Whether any meal was ever kept, which separates first use from an empty day. */
export async function hasAnyMeal(executor: SqlExecutor): Promise<boolean> {
  const rows = await executor.execute(
    'SELECT 1 FROM meal_entries WHERE deleted_at IS NULL LIMIT 1',
  );
  return rows.rows.length > 0;
}
