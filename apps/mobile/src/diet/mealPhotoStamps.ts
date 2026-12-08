import type { MealEntry } from '@orot/domain';
import { appLocaleTag } from '../i18n';
import { formatMealTimestamp } from './dietFormat';
import type {
  MealPhotoErrorCode,
  MealPhotoNative,
  MealPhotoStampResult,
} from './mealPhotoNative';

/**
 * What gets drawn on a meal's stamped photo copies, and when a copy is stale.
 *
 * Every photo of a meal shows the meal's own time (`occurredAt` in the meal's
 * `utcOffsetMinutes`), in the same format as the on-screen capsule, so the stamped text never
 * changes after travel or a time zone change. The key records exactly what the text was made
 * from: the format version, the instant, the offset, and the app language. Native code keeps the
 * key with each stamped file and returns only copies whose key matches, so a stale copy is never
 * shown or exported; editing the slot, menu or party size leaves the key, and the files, alone.
 * Keys and texts stay on the device and are never logged.
 */
export const MEAL_PHOTO_STAMP_FORMAT_VERSION = 1;

type StampedTime = Pick<MealEntry, 'occurredAt' | 'utcOffsetMinutes'>;

export function mealPhotoStampKey(
  meal: StampedTime,
  locale: string = appLocaleTag(),
): string {
  return JSON.stringify([
    MEAL_PHOTO_STAMP_FORMAT_VERSION,
    meal.occurredAt,
    meal.utcOffsetMinutes,
    locale,
  ]);
}

/** True when the drawn time changes, which is the only edit that needs new stamped copies. */
export function mealStampChanged(before: StampedTime, after: StampedTime) {
  return mealPhotoStampKey(before) !== mealPhotoStampKey(after);
}

/** Makes sure every listed photo has a stamped copy for the meal's current time. */
export function stampMealPhotos(
  native: MealPhotoNative,
  meal: StampedTime,
  photoIds: readonly string[],
): Promise<Record<string, MealPhotoStampResult>> {
  if (!photoIds.length) return Promise.resolve({});
  const text = formatMealTimestamp(meal.occurredAt, meal.utcOffsetMinutes);
  const key = mealPhotoStampKey(meal);
  return native.ensureStampedPhotos(photoIds.map(id => ({ id, text, key })));
}

/**
 * Saving a photo includes its stamped copy: any photo that is not ready fails the save with a
 * closed error code, so the caller shows the usual save failure (or the storage or lock copy).
 */
export async function requireMealPhotoStamps(
  native: MealPhotoNative,
  meal: StampedTime,
  photoIds: readonly string[],
): Promise<void> {
  const results = await stampMealPhotos(native, meal, photoIds);
  for (const id of photoIds) {
    const result = results[id];
    if (result?.status === 'ready') continue;
    throw Object.assign(new Error('A meal photo could not be stamped.'), {
      code: stampErrorCode(result),
    });
  }
}

function stampErrorCode(
  result: MealPhotoStampResult | undefined,
): MealPhotoErrorCode {
  if (result?.status !== 'failed') return 'MEAL_PHOTO_FAILED';
  switch (result.reason) {
    case 'storage_full':
      return 'MEAL_PHOTO_STORAGE_FULL';
    case 'protection_unavailable':
      return 'MEAL_PHOTO_PROTECTION_UNAVAILABLE';
    default:
      return 'MEAL_PHOTO_FAILED';
  }
}
