import type { MealEntry } from '@orot/domain';
import { appLocaleTag } from '../i18n';
import { formatMealTimestamp } from './dietFormat';
import type { MealPhotoNative, MealPhotoStampResult } from './mealPhotoNative';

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
