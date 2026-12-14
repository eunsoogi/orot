import {
  emptyMealNutrients,
  MEAL_LIMITS,
  restoreDetectedMealTime,
  type MealEntry,
  type MealMenuItem,
  type MealPhoto,
} from '@orot/domain';

/**
 * Pure edits from the meal detail (SPEC 5.3, 6, 7). Each returns the next meal, or an
 * error code the screen turns into copy. Nutrition stays unknown until PR 4 adds foods.
 */
export type MenuEditError = 'empty' | 'too_long' | 'limit';

export function manualMenuItem(name: string): MealMenuItem {
  return {
    name,
    nameSource: 'manual',
    nutritionSource: null,
    foodRef: null,
    servingLabel: '1인분',
    servingAmount: null,
    servingUnit: null,
    nutrientsPerServing: emptyMealNutrients(),
    portion: 1,
    shareTotal: null,
    sharePeople: null,
  };
}

function checkName(name: string): MenuEditError | null {
  const trimmed = name.trim();
  if (!trimmed) return 'empty';
  return trimmed.length > MEAL_LIMITS.menuNameLength ? 'too_long' : null;
}

export function addMenuName(
  meal: MealEntry,
  name: string,
  now: string,
): MealEntry | MenuEditError {
  if (meal.menuItems.length >= MEAL_LIMITS.menuItemsPerMeal) return 'limit';
  const error = checkName(name);
  if (error) return error;
  return {
    ...meal,
    menuItems: [...meal.menuItems, manualMenuItem(name.trim())],
    updatedAt: now,
  };
}

/** A renamed item becomes the person's own name; any nutrition already chosen stays. */
export function renameMenuItem(
  meal: MealEntry,
  index: number,
  name: string,
  now: string,
): MealEntry | MenuEditError {
  const error = checkName(name);
  if (error) return error;
  const trimmed = name.trim();
  if (meal.menuItems[index]?.name === trimmed) return meal;
  return {
    ...meal,
    menuItems: meal.menuItems.map((item, position) =>
      position === index
        ? { ...item, name: trimmed, nameSource: 'manual' }
        : item,
    ),
    updatedAt: now,
  };
}

export function removeMenuItem(
  meal: MealEntry,
  index: number,
  now: string,
): MealEntry {
  return {
    ...meal,
    menuItems: meal.menuItems.filter((_, position) => position !== index),
    updatedAt: now,
  };
}

/** The explicit meal preference is the add-menu default, not a summary of its items. */
export function displayedMealPartySize(
  meal: Pick<MealEntry, 'partySize' | 'menuItems'>,
): number | null {
  let maximum: number | null = null;
  for (const { sharePeople } of meal.menuItems)
    if (sharePeople !== null)
      maximum = Math.max(maximum ?? sharePeople, sharePeople);
  return maximum ?? meal.partySize;
}

/** Party size is 1 to 20 or unset; it never changes portions or nutrition (SPEC 7). */
export function setPartySize(
  meal: MealEntry,
  size: number | null,
  now: string,
): MealEntry {
  const next =
    size === null
      ? null
      : Math.max(1, Math.min(MEAL_LIMITS.partySizeMaximum, Math.round(size)));
  return next === meal.partySize
    ? meal
    : { ...meal, partySize: next, updatedAt: now };
}

/** "원래 시각으로 되돌리기" is offered only after a manual change of a read time. */
export function canRestoreTime(meal: MealEntry): boolean {
  return meal.timeSource === 'manual' && meal.detectedAt !== null;
}

/** Restores the time read from the earliest photo, with that photo's zone and source. */
export function restoreTime(
  meal: MealEntry,
  photos: readonly Pick<
    MealPhoto,
    'capturedAt' | 'utcOffsetMinutes' | 'timeSource'
  >[],
  now: string,
): MealEntry {
  const detected = photos.find(photo => photo.capturedAt === meal.detectedAt);
  return restoreDetectedMealTime(
    meal,
    detected ?? { utcOffsetMinutes: meal.utcOffsetMinutes, timeSource: 'exif' },
    now,
  );
}

/** The device offset at an instant, in minutes east of UTC. */
function deviceOffsetAt(instant: number): number {
  return -new Date(instant).getTimezoneOffset();
}

/**
 * The picker works in device-local time but shows the meal's own wall time, so a meal
 * eaten in another zone keeps that zone after its time is corrected.
 */
export function pickerValueFor(
  meal: Pick<MealEntry, 'occurredAt' | 'utcOffsetMinutes'>,
): Date {
  const instant = Date.parse(meal.occurredAt);
  return new Date(
    instant + (meal.utcOffsetMinutes - deviceOffsetAt(instant)) * 60_000,
  );
}

export function pickedMealTime(
  value: Date,
  meal: Pick<MealEntry, 'utcOffsetMinutes'>,
) {
  const shown = value.getTime();
  const instant =
    shown - (meal.utcOffsetMinutes - deviceOffsetAt(shown)) * 60_000;
  return {
    occurredAt: new Date(instant).toISOString(),
    utcOffsetMinutes: meal.utcOffsetMinutes,
  };
}
