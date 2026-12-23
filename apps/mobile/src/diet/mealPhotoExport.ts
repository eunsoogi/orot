import { mealLocalDate } from '@orot/domain';
import type { StoredMeal } from '@orot/storage';
import type { MealPhotoExportItem, MealPhotoFiles } from './mealPhotoNative';
import { mealPhotoStampRequest } from './mealPhotoStamps';

/**
 * What one export hands to the share sheet (SPEC 4.2-4.4): the stamped copies of the chosen
 * meals' photos, at most 20, meal time first and then photo order, each named
 * `orot-meal-YYYYMMDD-HHMM-N.jpg` from the meal's own local time. `N` counts photos with the same
 * minute within this export, so names never collide. The stamp text and key are the ones the
 * detail draws (`mealPhotoStamps.ts`), so an up-to-date copy is reused rather than redrawn.
 */
export const MEAL_EXPORT_PHOTO_LIMIT = 20;

/** Photo ids with files; all of them while the file lookup is still loading (`files` null). */
export function usablePhotoIds(
  stored: StoredMeal,
  files: Record<string, MealPhotoFiles> | null,
): string[] {
  return stored.photos
    .map(photo => photo.id)
    .filter(id => files === null || files[id] !== undefined);
}

/** Meal time first, then id, so meals at the same minute keep one order. */
export function byMealTime(a: StoredMeal, b: StoredMeal): number {
  const time = Date.parse(a.meal.occurredAt) - Date.parse(b.meal.occurredAt);
  return time || (a.meal.id < b.meal.id ? -1 : a.meal.id > b.meal.id ? 1 : 0);
}

/** `orot-meal-20261207-1234` from the time where the meal was eaten. */
export function mealExportFileBase(
  meal: Pick<StoredMeal['meal'], 'occurredAt' | 'utcOffsetMinutes'>,
): string {
  const date = mealLocalDate(meal.occurredAt, meal.utcOffsetMinutes);
  const clock = new Date(
    Date.parse(meal.occurredAt) + meal.utcOffsetMinutes * 60_000,
  )
    .toISOString()
    .slice(11, 16);
  return `orot-meal-${date.split('-').join('')}-${clock.replace(':', '')}`;
}

/** A chosen meal and the photos that had files when it was chosen. */
export interface MealExportChoice {
  readonly stored: StoredMeal;
  readonly photoIds: readonly string[];
}

export function mealExportChoice(
  stored: StoredMeal,
  files: Record<string, MealPhotoFiles> | null,
): MealExportChoice {
  return { stored, photoIds: usablePhotoIds(stored, files) };
}

export interface MealExportPlan {
  readonly items: MealPhotoExportItem[];
  /** Photos of the chosen meals already known to have no files; they are left out. */
  readonly missing: number;
  /** Usable photos past the limit of one export; the person is told about them. */
  readonly overLimit: number;
}

export function planMealExport(
  choices: readonly MealExportChoice[],
): MealExportPlan {
  const items: MealPhotoExportItem[] = [];
  const used = new Map<string, number>();
  let missing = 0;
  let overLimit = 0;
  const ordered = [...choices].sort((a, b) => byMealTime(a.stored, b.stored));
  for (const { stored, photoIds } of ordered) {
    missing += stored.photos.length - photoIds.length;
    let base: string | undefined;
    for (const id of photoIds) {
      const photo = stored.photos.find(candidate => candidate.id === id);
      const request = photo && mealPhotoStampRequest(photo, stored.meal);
      if (!request) {
        missing++;
        continue;
      }
      if (items.length === MEAL_EXPORT_PHOTO_LIMIT) {
        overLimit++;
        continue;
      }
      base ??= mealExportFileBase(stored.meal);
      const index = (used.get(base) ?? 0) + 1;
      used.set(base, index);
      items.push({ ...request, name: `${base}-${index}.jpg` });
    }
  }
  return { items, missing, overLimit };
}
