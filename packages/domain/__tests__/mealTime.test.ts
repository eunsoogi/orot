import {
  applyManualMealTime,
  chooseMealSlot,
  mealLocalDate,
  mealSlotForLocalTime,
  MealTimeInFutureError,
  resolveMealPhotoTime,
  restoreDetectedMealTime,
  type MealEntry,
} from '../src';

// Synthetic times only. Offsets are minutes east of UTC (+09:00 = 540).
const now = '2026-12-07T06:00:00.000Z'; // 15:00 in Seoul

const meal = (overrides: Partial<MealEntry> = {}): MealEntry => ({
  id: 'meal-1',
  occurredAt: '2026-12-07T03:34:10.000Z',
  utcOffsetMinutes: 540,
  timeSource: 'exif',
  detectedAt: '2026-12-07T03:34:10.000Z',
  slot: 'lunch',
  slotSource: 'auto',
  menuItems: [],
  partySize: null,
  createdAt: now,
  updatedAt: now,
  ...overrides,
});

describe('meal photo time priority', () => {
  it('reads EXIF capture time with its zone as a local 12:34 lunch on 2026-12-07', () => {
    const resolved = resolveMealPhotoTime({
      exif: { localTime: '2026-12-07T12:34:10', offsetMinutes: 540 },
      importedAt: now,
      deviceOffsetMinutes: 0,
      now,
    });
    expect(resolved).toEqual({
      capturedAt: '2026-12-07T03:34:10.000Z',
      utcOffsetMinutes: 540,
      timeSource: 'exif',
    });
    expect(mealLocalDate(resolved.capturedAt, resolved.utcOffsetMinutes)).toBe('2026-12-07');
    expect(mealSlotForLocalTime(resolved.capturedAt, resolved.utcOffsetMinutes)).toBe('lunch');
  });

  it('interprets EXIF time without a zone in the device zone at registration', () => {
    const resolved = resolveMealPhotoTime({
      exif: { localTime: '2026-12-07T08:00:00', offsetMinutes: null },
      importedAt: now,
      deviceOffsetMinutes: 540,
      now,
    });
    expect(resolved.capturedAt).toBe('2026-12-06T23:00:00.000Z');
    expect(resolved.utcOffsetMinutes).toBe(540);
  });

  it('prefers the in-app camera instant over any photo metadata', () => {
    const resolved = resolveMealPhotoTime({
      cameraAt: '2026-12-07T05:59:00.000Z',
      exif: { localTime: '2026-12-07T08:00:00', offsetMinutes: 540 },
      importedAt: now,
      deviceOffsetMinutes: 540,
      now,
    });
    expect(resolved.timeSource).toBe('camera');
  });

  it.each([
    ['a malformed value', '2026-02-31T12:00:00'],
    ['a time more than five minutes ahead', '2026-12-07T15:06:00'],
  ])('ignores %s and falls back to the library time, then registration', (_label, localTime) => {
    const withAsset = resolveMealPhotoTime({
      exif: { localTime, offsetMinutes: 540 },
      assetAt: '2026-12-07T01:00:00.000Z',
      importedAt: now,
      deviceOffsetMinutes: 540,
      now,
    });
    expect(withAsset.timeSource).toBe('asset');
    const withoutAsset = resolveMealPhotoTime({
      exif: { localTime, offsetMinutes: 540 },
      importedAt: now,
      deviceOffsetMinutes: 540,
      now,
    });
    expect(withoutAsset).toEqual({
      capturedAt: now,
      utcOffsetMinutes: 540,
      timeSource: 'imported',
    });
  });

  it('accepts a time up to five minutes ahead to absorb clock drift', () => {
    const resolved = resolveMealPhotoTime({
      exif: { localTime: '2026-12-07T15:04:59', offsetMinutes: 540 },
      importedAt: now,
      deviceOffsetMinutes: 540,
      now,
    });
    expect(resolved.timeSource).toBe('exif');
  });
});

describe('meal slots and local days', () => {
  it.each([
    ['04:59', 'lateNight'],
    ['05:00', 'breakfast'],
    ['10:59', 'breakfast'],
    ['11:00', 'lunch'],
    ['15:59', 'lunch'],
    ['16:00', 'snack'],
    ['18:00', 'dinner'],
    ['21:59', 'dinner'],
    ['22:00', 'lateNight'],
  ])('assigns %s local time to %s', (time, slot) => {
    expect(mealSlotForLocalTime(`2026-12-07T${time}:00+09:00`, 540)).toBe(slot);
  });

  it('keeps the local day and time of a meal eaten in another zone', () => {
    // 12:30 lunch in New York (UTC-05:00) stays 12:30 lunch on the same date.
    const occurredAt = '2026-12-07T17:30:00.000Z';
    expect(mealLocalDate(occurredAt, -300)).toBe('2026-12-07');
    expect(mealSlotForLocalTime(occurredAt, -300)).toBe('lunch');
  });
});

describe('manual meal time edits', () => {
  it('moves 12:34 lunch to 09:10 breakfast and marks the time manual', () => {
    const edited = applyManualMealTime(
      meal(),
      { occurredAt: '2026-12-07T00:10:00.000Z', utcOffsetMinutes: 540 },
      now,
    );
    expect(edited).toMatchObject({ slot: 'breakfast', timeSource: 'manual' });
    expect(edited.detectedAt).toBe('2026-12-07T03:34:10.000Z');
  });

  it('keeps a slot the person chose when the time changes', () => {
    const chosen = chooseMealSlot(meal(), 'snack', now);
    const edited = applyManualMealTime(
      chosen,
      { occurredAt: '2026-12-07T00:10:00.000Z', utcOffsetMinutes: 540 },
      now,
    );
    expect(edited.slot).toBe('snack');
    expect(edited.slotSource).toBe('manual');
  });

  it('rejects a future time without changing the meal', () => {
    const original = meal();
    expect(() =>
      applyManualMealTime(
        original,
        { occurredAt: '2026-12-07T06:00:01.000Z', utcOffsetMinutes: 540 },
        now,
      ),
    ).toThrow(MealTimeInFutureError);
    expect(original.timeSource).toBe('exif');
  });

  it('restores the detected time and its source', () => {
    const edited = applyManualMealTime(
      meal(),
      { occurredAt: '2026-12-07T00:10:00.000Z', utcOffsetMinutes: 540 },
      now,
    );
    const restored = restoreDetectedMealTime(
      edited,
      { utcOffsetMinutes: 540, timeSource: 'exif' },
      now,
    );
    expect(restored).toMatchObject({
      occurredAt: '2026-12-07T03:34:10.000Z',
      timeSource: 'exif',
      slot: 'lunch',
    });
    expect(() =>
      restoreDetectedMealTime(
        meal({ detectedAt: null, timeSource: 'imported' }),
        {
          utcOffsetMinutes: 540,
          timeSource: 'imported',
        },
        now,
      ),
    ).toThrow();
  });
});
