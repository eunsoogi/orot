import type { MealEntry, MealPhoto } from './meals';
import { mealSlotForLocalTime } from './mealTime';

/**
 * Builds a new meal from its photos. The meal time is the earliest photo time,
 * and the automatically read time is remembered in `detectedAt` unless the only
 * time available was the registration time. Party size starts unrecorded and
 * the food list starts empty: nothing is filled in on the person's behalf.
 */
export function newMealFromPhotos(
  id: string,
  photos: readonly Pick<MealPhoto, 'capturedAt' | 'utcOffsetMinutes' | 'timeSource'>[],
  now: string,
): MealEntry {
  const earliest = [...photos].sort(
    (left, right) => Date.parse(left.capturedAt) - Date.parse(right.capturedAt),
  )[0];
  if (!earliest) throw new Error('A meal needs at least one photo.');
  return {
    id,
    occurredAt: earliest.capturedAt,
    utcOffsetMinutes: earliest.utcOffsetMinutes,
    timeSource: earliest.timeSource,
    detectedAt: earliest.timeSource === 'imported' ? null : earliest.capturedAt,
    slot: mealSlotForLocalTime(earliest.capturedAt, earliest.utcOffsetMinutes),
    slotSource: 'auto',
    menuItems: [],
    partySize: null,
    createdAt: now,
    updatedAt: now,
  };
}

/** Keeps the first of photos that share content, for one selection that contains the same picture twice. */
export function uniqueMealPhotosByContent<T extends Pick<MealPhoto, 'contentHash'>>(
  photos: readonly T[],
): T[] {
  const seen = new Set<string>();
  return photos.filter((photo) => {
    if (seen.has(photo.contentHash)) return false;
    seen.add(photo.contentHash);
    return true;
  });
}
