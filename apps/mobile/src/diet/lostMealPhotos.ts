import {
  listVisibleMealPhotosByHash,
  relinkMissingMealPhotos,
  type RegisteredMealPhoto,
  type SqlDatabase,
} from '@orot/storage';
import type { MealPhotoNative } from './mealPhotoNative';
import type { PreparedMealPhoto } from './mealRegistration';

export interface LostPhotoRestore {
  /** Photo rows now pointing at the new copies; their meals show them again. */
  readonly restored: readonly RegisteredMealPhoto[];
  /** New photos that did not replace a lost one and go through the usual duplicate check. */
  readonly rest: PreparedMealPhoto[];
}

/**
 * Re-adding the original of a photo whose files are gone puts it back into the meal that
 * still lists it (#3253). A photo is only treated as lost when the native store answers,
 * reports its files missing, and has the new copy's files, so a store that cannot be read
 * never turns existing photos into replacements. Photos with files keep the duplicate check.
 * A retry passes copies an earlier attempt already relinked; they count as restored (#3288).
 */
export async function restoreLostMealPhotos(
  database: SqlDatabase,
  native: MealPhotoNative,
  photos: readonly PreparedMealPhoto[],
): Promise<LostPhotoRestore> {
  const rows = await listVisibleMealPhotosByHash(
    database,
    photos.map(photo => photo.contentHash),
  );
  const linked = rows.filter(row => photos.some(photo => photo.id === row.id));
  const restored = [
    ...linked,
    ...(await relinkLost(database, native, photos, rows, linked)),
  ];
  const restoredIds = new Set(restored.map(photo => photo.id));
  return {
    restored,
    rest: photos.filter(photo => !restoredIds.has(photo.id)),
  };
}

async function relinkLost(
  database: SqlDatabase,
  native: MealPhotoNative,
  photos: readonly PreparedMealPhoto[],
  rows: readonly RegisteredMealPhoto[],
  linked: readonly RegisteredMealPhoto[],
): Promise<RegisteredMealPhoto[]> {
  const candidates = photos.filter(photo =>
    linked.every(row => row.id !== photo.id),
  );
  if (rows.length === linked.length || candidates.length === 0) return [];
  let files: Record<string, unknown>;
  try {
    files = await native.photoFiles([
      ...rows.map(row => row.id),
      ...candidates.map(photo => photo.id),
    ]);
  } catch {
    return [];
  }
  const replacements = candidates.flatMap(photo => {
    const missing = rows.find(
      row => row.contentHash === photo.contentHash && !files[row.id],
    );
    return missing && files[photo.id] ? [{ missingId: missing.id, photo }] : [];
  });
  return replacements.length
    ? relinkMissingMealPhotos(database, replacements)
    : [];
}
