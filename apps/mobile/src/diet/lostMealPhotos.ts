import {
  listVisibleMealPhotosByHash,
  relinkMissingMealPhotos,
  type SqlDatabase,
} from '@orot/storage';
import type { MealPhoto } from '@orot/domain';
import type { MealPhotoNative } from './mealPhotoNative';
import type { PreparedMealPhoto } from './mealRegistration';

export interface LostPhotoRestore {
  /** Photo rows now pointing at the new copies; their meals show them again. */
  readonly restored: readonly MealPhoto[];
  /** New photos that did not replace a lost one and go through the usual duplicate check. */
  readonly rest: PreparedMealPhoto[];
}

/**
 * Re-adding the original of a photo whose files are gone puts it back into the meal that
 * still lists it (#3253). A photo is only treated as lost when the native store answers,
 * reports its files missing, and has the new copy's files, so a store that cannot be read
 * never turns existing photos into replacements. Photos with files keep the duplicate check.
 */
export async function restoreLostMealPhotos(
  database: SqlDatabase,
  native: MealPhotoNative,
  photos: readonly PreparedMealPhoto[],
): Promise<LostPhotoRestore> {
  const unchanged = { restored: [], rest: [...photos] };
  const rows = await listVisibleMealPhotosByHash(
    database,
    photos.map(photo => photo.contentHash),
  );
  if (rows.length === 0) return unchanged;
  let files: Record<string, unknown>;
  try {
    files = await native.photoFiles([
      ...rows.map(row => row.id),
      ...photos.map(photo => photo.id),
    ]);
  } catch {
    return unchanged;
  }
  const replacements = photos.flatMap(photo => {
    const missing = rows.find(
      row => row.contentHash === photo.contentHash && !files[row.id],
    );
    return missing && files[photo.id] ? [{ missingId: missing.id, photo }] : [];
  });
  if (replacements.length === 0) return unchanged;
  const restored = await relinkMissingMealPhotos(database, replacements);
  const restoredIds = new Set(restored.map(photo => photo.id));
  return {
    restored,
    rest: photos.filter(photo => !restoredIds.has(photo.id)),
  };
}
