import { MEAL_LIMITS, type MealEntry, type MealPhoto } from './meals';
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

/** Photos taken within this gap of the previous one join the same meal. */
export const MEAL_GROUPING_GAP_MS = 30 * 60 * 1000;

/**
 * Suggests meals for photos added together: photos sorted by time form one meal
 * while each is within 30 minutes of the previous one, and a meal that reaches
 * five photos continues in the next meal. People can still split or merge.
 */
export function groupMealPhotosByTime<T extends Pick<MealPhoto, 'capturedAt'>>(
  photos: readonly T[],
): T[][] {
  const sorted = [...photos].sort(
    (left, right) => Date.parse(left.capturedAt) - Date.parse(right.capturedAt),
  );
  const groups: T[][] = [];
  for (const photo of sorted) {
    const current = groups.at(-1);
    const previous = current?.at(-1);
    const joins =
      current &&
      previous &&
      current.length < MEAL_LIMITS.photosPerMeal &&
      Date.parse(photo.capturedAt) - Date.parse(previous.capturedAt) <= MEAL_GROUPING_GAP_MS;
    if (joins) current.push(photo);
    else groups.push([photo]);
  }
  return groups;
}
