import type { StoredMeal } from '@orot/storage';
import { formatMealTimestamp } from '../dietFormat';
import {
  MEAL_EXPORT_PHOTO_LIMIT,
  mealExportChoice,
  mealExportFileBase,
  planMealExport,
  usablePhotoIds,
} from '../mealPhotoExport';
import { mealPhotoStampKey } from '../mealPhotoStamps';

/** SPEC 4.2-4.4: names, order and the 20-photo limit. Synthetic meals only. */
function meal(id: string, occurredAt: string, photos: number, offset = 540) {
  return {
    meal: { id, occurredAt, utcOffsetMinutes: offset },
    photos: Array.from({ length: photos }, (_, index) => ({
      id: `${id}-p${index}`,
    })),
    menuRecognition: null,
    deletedAt: null,
  } as unknown as StoredMeal;
}

const all = (stored: StoredMeal) => mealExportChoice(stored, null);

test('names come from the local time where the meal was eaten', () => {
  expect(
    mealExportFileBase({
      occurredAt: '2026-12-07T15:04:00.000Z',
      utcOffsetMinutes: 540,
    }),
  ).toBe('orot-meal-20261208-0004');
  expect(
    mealExportFileBase({
      occurredAt: '2026-12-07T15:04:00.000Z',
      utcOffsetMinutes: -300,
    }),
  ).toBe('orot-meal-20261207-1004');
});

test('meals go in time order, photos in their order, and the same minute keeps counting', () => {
  const later = meal('b', '2026-12-07T03:34:00.000Z', 2);
  const earlier = meal('a', '2026-12-07T00:10:00.000Z', 1);
  const sameMinute = meal('c', '2026-12-07T03:34:30.000Z', 1);
  const plan = planMealExport([later, sameMinute, earlier].map(all));
  expect(plan.items.map(item => [item.id, item.name])).toEqual([
    ['a-p0', 'orot-meal-20261207-0910-1.jpg'],
    ['b-p0', 'orot-meal-20261207-1234-1.jpg'],
    ['b-p1', 'orot-meal-20261207-1234-2.jpg'],
    ['c-p0', 'orot-meal-20261207-1234-3.jpg'],
  ]);
  expect(plan.items[1]).toEqual(
    expect.objectContaining({
      text: formatMealTimestamp(later.meal.occurredAt, 540),
      key: mealPhotoStampKey(later.meal),
    }),
  );
  expect(plan.missing).toBe(0);
});

test('photos without files are left out and counted; the plan stops at 20', () => {
  const stored = meal('a', '2026-12-07T00:10:00.000Z', 3);
  const files = { 'a-p0': {}, 'a-p2': {} } as never;
  expect(usablePhotoIds(stored, files)).toEqual(['a-p0', 'a-p2']);
  expect(usablePhotoIds(stored, null)).toHaveLength(3);
  const partial = planMealExport([mealExportChoice(stored, files)]);
  expect(partial.items.map(item => item.name)).toEqual([
    'orot-meal-20261207-0910-1.jpg',
    'orot-meal-20261207-0910-2.jpg',
  ]);
  expect(partial.missing).toBe(1);

  const many = [0, 1, 2].map(hour =>
    meal(`m${hour}`, `2026-12-07T0${hour}:00:00.000Z`, 8),
  );
  const capped = planMealExport(many.map(all));
  expect(capped.items).toHaveLength(MEAL_EXPORT_PHOTO_LIMIT);
  expect(capped.items.at(-1)?.id).toBe('m2-p3');
});
