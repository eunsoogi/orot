import type { StoredMeal } from '@orot/storage';
import {
  mealExportChoice,
  mealExportFileBase,
  planMealExport,
  usablePhotoIds,
} from '../mealPhotoExport';
import { mealPhotoStampRequest } from '../mealPhotoStamps';

/** SPEC 4.2-4.4: names and order. Synthetic meals only. */
function meal(id: string, occurredAt: string, photos: number, offset = 540) {
  return {
    meal: { id, occurredAt, utcOffsetMinutes: offset },
    photos: Array.from({ length: photos }, (_, index) => ({
      id: `${id}-p${index}`,
      capturedAt: occurredAt,
      utcOffsetMinutes: offset + (index % 2) * 60,
      timeSource: 'exif',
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
      ...mealPhotoStampRequest(later.photos[0]!, later.meal),
    }),
  );
  expect(plan.items[1]?.text).toMatch(/^12:34\n/u);
  expect(plan.items[2]?.text).toMatch(/^12:34\n/u);
  expect(plan.items[1]?.key).not.toBe(plan.items[2]?.key);
  expect(plan.missing).toBe(0);
});

test('photos without files are left out and counted; no number limits the plan', () => {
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
    meal(`m${hour}`, `2026-12-07T0${hour}:00:00.000Z`, 30),
  );
  const { items } = planMealExport([many[2]!, many[0]!, many[1]!].map(all));
  expect(items.map(item => item.id)).toEqual(
    many.flatMap(({ photos }) => photos.map(photo => photo.id)),
  );
  expect(new Set(items.map(item => item.name)).size).toBe(90);
});

test('modified meal time and its saved offset drive export, not capture provenance', () => {
  const stored = meal('a', '2026-12-07T23:10:00.000Z', 1, 540);
  const imported = {
    ...stored.photos[0]!,
    capturedAt: '',
    timeSource: 'imported' as const,
  };
  const request = mealPhotoStampRequest(imported, stored.meal);
  const edited = {
    ...stored,
    meal: {
      ...stored.meal,
      occurredAt: '2026-12-10T00:00:00.000Z',
      utcOffsetMinutes: -210,
    },
    photos: [imported],
  };
  const editedRequest = mealPhotoStampRequest(imported, edited.meal);
  expect(request?.text).toBe('08:10\n2026년 12월 8일');
  expect(editedRequest?.text).toBe('20:30\n2026년 12월 9일');
  expect(editedRequest?.key).not.toBe(request?.key);
  expect(planMealExport([all(edited)]).items[0]).toMatchObject({
    ...editedRequest,
    name: 'orot-meal-20261209-2030-1.jpg',
  });
  expect(
    mealPhotoStampRequest(imported, { ...edited.meal, utcOffsetMinutes: 900 }),
  ).toBeUndefined();
  expect(
    planMealExport([
      all({ ...edited, meal: { ...edited.meal, occurredAt: '' } }),
    ]),
  ).toEqual({
    items: [],
    missing: 1,
  });
});
