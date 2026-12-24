import { newMealFromPhotos } from '@orot/domain';
import {
  addDays,
  formatMealTimestamp,
  mealDetailTitleLabel,
  menuSummary,
  partyLabel,
  weekOf,
} from '../dietFormat';
import {
  addMenuName,
  canRestoreTime,
  pickedMealTime,
  pickerValueFor,
  removeMenuItem,
  renameMenuItem,
  restoreTime,
  setPartySize,
} from '../mealEdits';
import {
  canMergeWithPrevious,
  mergeWithPrevious,
  prepareImportedPhotos,
  splitMealDraft,
} from '../mealRegistration';
import { applyManualMealTime } from '@orot/domain';
import { preparedPhoto, storedResult } from '../testSupport/dietTestSupport';

const now = '2026-12-07T06:00:00.000Z';
const photo = preparedPhoto('a', '2026-12-07T03:34:10.000Z');
const meal = newMealFromPhotos('meal-1', [photo], now);

test('formats a meal in the zone where it was eaten', () => {
  // The day period text depends on the ICU data of the runtime; the wall time must not.
  expect(formatMealTimestamp(meal.occurredAt, meal.utcOffsetMinutes)).toMatch(
    /^2026\. 12\. 7\. \(월\) (오후|PM) 12:34$/,
  );
  expect(partyLabel(null)).toBeNull();
  expect(partyLabel(1)).toBe('혼자');
  expect(partyLabel(3)).toBe('3명');
  expect(weekOf('2026-12-09')).toEqual([
    '2026-12-07',
    '2026-12-08',
    '2026-12-09',
    '2026-12-10',
    '2026-12-11',
    '2026-12-12',
    '2026-12-13',
  ]);
  expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
});

test('menu names are trimmed, limited to 12 and 60 characters, and renames become manual', () => {
  const one = addMenuName(meal, '  김치찌개 ', now);
  if (typeof one === 'string') throw new Error(one);
  expect(
    one.menuItems.map(item => [
      item.name,
      item.nameSource,
      item.nutritionSource,
    ]),
  ).toEqual([['김치찌개', 'manual', null]]);
  expect(addMenuName(meal, '   ', now)).toBe('empty');
  expect(addMenuName(meal, '가'.repeat(61), now)).toBe('too_long');
  let full = one;
  for (let index = 1; index < 12; index += 1) {
    const next = addMenuName(full, `메뉴 ${index}`, now);
    if (typeof next === 'string') throw new Error(next);
    full = next;
  }
  expect(addMenuName(full, '하나 더', now)).toBe('limit');
  const ai = {
    ...one,
    menuItems: [{ ...one.menuItems[0]!, nameSource: 'ai' as const }],
  };
  const renamed = renameMenuItem(ai, 0, '된장찌개', now);
  expect(typeof renamed !== 'string' && renamed.menuItems[0]!.nameSource).toBe(
    'manual',
  );
  expect(renameMenuItem(ai, 0, '김치찌개', now)).toBe(ai);
  expect(removeMenuItem(one, 0, now).menuItems).toEqual([]);
  expect(menuSummary(full)).toBe('김치찌개 외 11개');
});

test('party size stays between 1 and 20 and can be cleared', () => {
  expect(setPartySize(meal, 3, now).partySize).toBe(3);
  expect(setPartySize(meal, 0, now).partySize).toBe(1);
  expect(setPartySize(meal, 40, now).partySize).toBe(20);
  expect(
    setPartySize({ ...meal, partySize: 2 }, null, now).partySize,
  ).toBeNull();
  expect(setPartySize(meal, null, now)).toBe(meal);
});

test('a corrected time keeps the meal zone and can be restored to the read time', () => {
  const shown = pickerValueFor(meal);
  const picked = pickedMealTime(shown, meal);
  expect(picked).toEqual({
    occurredAt: meal.occurredAt,
    utcOffsetMinutes: meal.utcOffsetMinutes,
  });
  const edited = applyManualMealTime(
    meal,
    pickedMealTime(new Date(shown.getTime() + 3_600_000), meal),
    now,
  );
  expect(edited.timeSource).toBe('manual');
  expect(canRestoreTime(edited)).toBe(true);
  const restored = restoreTime(edited, [photo], now);
  expect(restored.occurredAt).toBe(meal.occurredAt);
  expect(restored.timeSource).toBe('exif');
  expect(canRestoreTime(restored)).toBe(false);
});

test('prepared photos record failures, drop repeated content and resolve times', () => {
  const first = storedResult('b', '2026-12-07T12:00:00');
  const repeat = { ...storedResult('b'), contentHash: first.contentHash };
  const noTime = storedResult('c', null);
  const result = prepareImportedPhotos(
    [first, { status: 'failed', reason: 'unsupported' }, repeat, noTime],
    { now, deviceOffsetMinutes: 540 },
  );
  expect(result.failures).toEqual(['unsupported']);
  expect(result.repeatedIds).toEqual([repeat.id]);
  expect(result.photos.map(item => [item.timeSource, item.capturedAt])).toEqual(
    [
      ['exif', '2026-12-07T03:00:00.000Z'],
      ['imported', now],
    ],
  );
});

test('review drafts split at a photo and merge back, also past five photos', () => {
  const photos = ['1', '2', '3'].map(digit => preparedPhoto(digit));
  const drafts = [{ key: photos[0]!.id, photos }];
  const split = splitMealDraft(drafts, 0, 2);
  expect(split.map(draft => draft.photos.length)).toEqual([2, 1]);
  expect(canMergeWithPrevious(split, 1)).toBe(true);
  expect(mergeWithPrevious(split, 1)).toEqual(drafts);
  const big = [
    { key: 'x', photos: ['4', '5', '6'].map(digit => preparedPhoto(digit)) },
    { key: 'y', photos: ['7', '8', '9'].map(digit => preparedPhoto(digit)) },
  ];
  expect(canMergeWithPrevious(big, 1)).toBe(true);
  const [merged, ...rest] = mergeWithPrevious(big, 1);
  expect(rest).toEqual([]);
  expect(merged!.photos.map(({ id }) => id)).toEqual(
    big.flatMap(draft => draft.photos.map(({ id }) => id)),
  );
});

test('the spoken detail title names the year only for another year', () => {
  const evening = {
    occurredAt: '2025-12-07T09:10:00.000Z',
    utcOffsetMinutes: 540,
  };
  expect(mealDetailTitleLabel(evening, '2025-12-08')).toMatch(
    /^식사, 12월 7일 \S+ 6:10$/,
  );
  expect(mealDetailTitleLabel(evening, '2026-12-07')).toMatch(
    /^식사, 2025년 12월 7일 \S+ 6:10$/,
  );
  // The meal's own zone decides its year: 31 Dec 23:30 in Seoul is still 2025 there.
  const lastNight = {
    occurredAt: '2025-12-31T14:30:00.000Z',
    utcOffsetMinutes: 540,
  };
  expect(mealDetailTitleLabel(lastNight, '2025-12-31')).toMatch(
    /^식사, 12월 31일 \S+ 11:30$/,
  );
  expect(mealDetailTitleLabel(lastNight, '2026-01-01')).toMatch(
    /^식사, 2025년 12월 31일 \S+ 11:30$/,
  );
  // 16:00 UTC on 31 Dec is already 1 January in Seoul: its year is the new one.
  const newYear = {
    occurredAt: '2025-12-31T16:00:00.000Z',
    utcOffsetMinutes: 540,
  };
  expect(mealDetailTitleLabel(newYear, '2026-01-01')).toMatch(
    /^식사, 1월 1일 \S+ 1:00$/,
  );
  expect(mealDetailTitleLabel(newYear, '2025-12-31')).toMatch(
    /^식사, 2026년 1월 1일 \S+ 1:00$/,
  );
});
