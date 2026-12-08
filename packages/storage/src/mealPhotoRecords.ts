import { MealPhotoSchema, type MealPhoto } from '@orot/domain';
import {
  assertMealPhotosUnregistered,
  insertMealPhotoRows,
  MealNotFoundError,
} from './mealRecords';
import type { SqlDatabase, SqlExecutor } from './sql';

/**
 * Photo membership of a meal. Photo rows never change the meal summary, so
 * adding, removing or reordering photos does not alter what AI features quote.
 * Duplicate prevention uses the original-bytes hash and, for photos found by
 * day classification, the photo library identifier.
 */
export class MealPhotoLimitError extends Error {
  constructor() {
    super('A meal holds at most five photos.');
    this.name = 'MealPhotoLimitError';
  }
}

/** Removing the last photo would leave a meal without photos; the caller asks to delete the meal instead. */
export class MealLastPhotoError extends Error {
  constructor() {
    super('The last photo of a meal cannot be removed.');
    this.name = 'MealLastPhotoError';
  }
}

async function visiblePhotoCount(executor: SqlExecutor, mealId: string) {
  const meal = await executor.execute(
    'SELECT (SELECT count(*) FROM meal_photos WHERE meal_id = ?) AS photos FROM meal_entries WHERE id = ? AND deleted_at IS NULL',
    [mealId, mealId],
  );
  const row = meal.rows[0];
  if (!row) throw new MealNotFoundError();
  return Number(row.photos);
}

/** Appends photos after the existing ones, within the five-photo limit. */
export async function addMealPhotos(
  database: SqlDatabase,
  mealId: string,
  photos: readonly Omit<MealPhoto, 'order' | 'mealId'>[],
): Promise<MealPhoto[]> {
  let added: MealPhoto[] = [];
  await database.transaction(async (transaction) => {
    const count = await visiblePhotoCount(transaction, mealId);
    if (count + photos.length > 5) throw new MealPhotoLimitError();
    added = photos.map((photo, index) =>
      MealPhotoSchema.parse({ ...photo, mealId, order: count + index }),
    );
    await assertMealPhotosUnregistered(transaction, added);
    await insertMealPhotoRows(transaction, added);
  });
  return added;
}

async function rewriteOrder(executor: SqlExecutor, photos: readonly MealPhoto[]) {
  // The column and the payload copy of the order are rewritten together.
  for (const [order, photo] of photos.entries()) {
    const parsed = MealPhotoSchema.parse({ ...photo, order });
    await executor.execute('UPDATE meal_photos SET ordinal = ?, payload_json = ? WHERE id = ?', [
      order,
      JSON.stringify(parsed),
      photo.id,
    ]);
  }
}

async function photosOf(executor: SqlExecutor, mealId: string): Promise<MealPhoto[]> {
  const rows = await executor.execute(
    'SELECT payload_json FROM meal_photos WHERE meal_id = ? ORDER BY ordinal',
    [mealId],
  );
  return rows.rows.map((row) => MealPhotoSchema.parse(JSON.parse(String(row.payload_json))));
}

/**
 * Removes one photo row and renumbers the rest. Returns the removed photo so
 * the native store can discard its files after this commit.
 */
export async function removeMealPhoto(
  database: SqlDatabase,
  mealId: string,
  photoId: string,
): Promise<MealPhoto> {
  let removed: MealPhoto | undefined;
  await database.transaction(async (transaction) => {
    const count = await visiblePhotoCount(transaction, mealId);
    const photos = await photosOf(transaction, mealId);
    removed = photos.find((photo) => photo.id === photoId);
    if (!removed) throw new MealNotFoundError();
    if (count <= 1) throw new MealLastPhotoError();
    await transaction.execute('DELETE FROM meal_photos WHERE id = ?', [photoId]);
    await rewriteOrder(
      transaction,
      photos.filter((photo) => photo.id !== photoId),
    );
  });
  return removed!;
}

/** Moves one photo to a new position; position 0 is the cover photo. */
export async function moveMealPhoto(
  database: SqlDatabase,
  mealId: string,
  photoId: string,
  toOrder: number,
): Promise<void> {
  await database.transaction(async (transaction) => {
    await visiblePhotoCount(transaction, mealId);
    const photos = await photosOf(transaction, mealId);
    const from = photos.findIndex((photo) => photo.id === photoId);
    if (from < 0 || !Number.isInteger(toOrder) || toOrder < 0 || toOrder >= photos.length)
      throw new RangeError('Invalid photo position.');
    const [moved] = photos.splice(from, 1);
    photos.splice(toOrder, 0, moved!);
    await rewriteOrder(transaction, photos);
  });
}

/**
 * Registered photos among the given keys, for day classification. Photos of a
 * meal whose deletion is pending still count until the deletion is committed.
 */
export async function findRegisteredMealPhotos(
  executor: SqlExecutor,
  keys: { readonly contentHashes?: readonly string[]; readonly assetLocalIds?: readonly string[] },
): Promise<{ readonly contentHashes: Set<string>; readonly assetLocalIds: Set<string> }> {
  const rows = await executor.execute(
    'SELECT content_hash, asset_local_id FROM meal_photos WHERE content_hash IN (SELECT value FROM json_each(?)) OR asset_local_id IN (SELECT value FROM json_each(?))',
    [JSON.stringify(keys.contentHashes ?? []), JSON.stringify(keys.assetLocalIds ?? [])],
  );
  const contentHashes = new Set<string>();
  const assetLocalIds = new Set<string>();
  for (const row of rows.rows) {
    contentHashes.add(String(row.content_hash));
    if (typeof row.asset_local_id === 'string') assetLocalIds.add(row.asset_local_id);
  }
  return { contentHashes, assetLocalIds };
}

/** A photo row of a visible meal, by content hash. */
export interface RegisteredMealPhoto {
  readonly id: string;
  readonly mealId: string;
  readonly contentHash: string;
}

/**
 * Photo rows of visible meals registered under the given hashes. Meals whose deletion is
 * pending are left out: their files are hidden on purpose and come back on undo.
 */
export async function listVisibleMealPhotosByHash(
  executor: SqlExecutor,
  contentHashes: readonly string[],
): Promise<RegisteredMealPhoto[]> {
  if (contentHashes.length === 0) return [];
  const rows = await executor.execute(
    'SELECT p.id, p.meal_id, p.content_hash FROM meal_photos p JOIN meal_entries m ON m.id = p.meal_id ' +
      'WHERE m.deleted_at IS NULL AND p.content_hash IN (SELECT value FROM json_each(?)) ORDER BY p.id',
    [JSON.stringify(contentHashes)],
  );
  return rows.rows.map((row) => ({
    id: String(row.id),
    mealId: String(row.meal_id),
    contentHash: String(row.content_hash),
  }));
}

/**
 * Points photo rows whose files are gone at newly stored copies of the same image (#3253).
 * Each row keeps its meal, order, capture time and library identifier; only the photo id and
 * the stored size follow the new copy, so its files become owned when this commits. Rows
 * that changed meanwhile (removed, deleted meal, other hash) are skipped. All or nothing.
 */
export async function relinkMissingMealPhotos(
  database: SqlDatabase,
  replacements: readonly {
    readonly missingId: string;
    readonly photo: Pick<MealPhoto, 'id' | 'contentHash' | 'width' | 'height'>;
  }[],
): Promise<MealPhoto[]> {
  const relinked: MealPhoto[] = [];
  if (replacements.length === 0) return relinked;
  await database.transaction(async (transaction) => {
    for (const { missingId, photo } of replacements) {
      const rows = await transaction.execute(
        'SELECT p.payload_json FROM meal_photos p JOIN meal_entries m ON m.id = p.meal_id ' +
          'WHERE p.id = ? AND p.content_hash = ? AND m.deleted_at IS NULL',
        [missingId, photo.contentHash],
      );
      const row = rows.rows[0];
      if (!row) continue;
      const previous = MealPhotoSchema.parse(JSON.parse(String(row.payload_json)));
      const next = MealPhotoSchema.parse({
        ...previous,
        id: photo.id,
        width: photo.width,
        height: photo.height,
      });
      await transaction.execute('UPDATE meal_photos SET id = ?, payload_json = ? WHERE id = ?', [
        next.id,
        JSON.stringify(next),
        missingId,
      ]);
      relinked.push(next);
    }
  });
  return relinked;
}

/**
 * Every photo id that still has a row, including meals whose deletion can be
 * undone. The native store keeps exactly these files and removes the rest.
 */
export async function listRetainedMealPhotoIds(executor: SqlExecutor): Promise<string[]> {
  const rows = await executor.execute('SELECT id FROM meal_photos ORDER BY id');
  return rows.rows.map((row) => String(row.id));
}
