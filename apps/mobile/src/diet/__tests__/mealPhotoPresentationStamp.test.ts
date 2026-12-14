import { formatMealPhotoTime } from '../dietFormat';
import type { MealPhotoDisplayStamp } from '../MealPhotoView';
import { mealPhotoPresentationStamp } from '../mealPhotoPresentationStamp';
import { mealPhotoStampRequest } from '../mealPhotoStamps';
import { preparedPhoto } from '../testSupport/dietTestSupport';
import type { MealPhotoStamps } from '../useMealPhotoStamps';

const photo = {
  ...preparedPhoto('a'),
  mealId: 'synthetic-meal',
  order: 0,
  timeSource: 'exif' as const,
  capturedAt: '2026-12-07T04:00:00.000Z',
  utcOffsetMinutes: 540,
};
const meal = { occurredAt: '2026-12-07T09:30:00.000Z', utcOffsetMinutes: 540 };
const original = {
  display: 'file:///synthetic-original.jpg',
  thumbnail: 'file:///synthetic-thumbnail.jpg',
};
const stamp = {
  status: 'ready' as const,
  stamped: 'file:///synthetic-meal-v3.jpg',
};
const state = (result: MealPhotoStamps['results']): MealPhotoStamps => ({
  results: result,
  pending: result === null,
  slow: false,
  failed: false,
});

test('uses only the exact current photo receipt, retaining explicit pending or failed display', () => {
  const display = (
    given: MealPhotoStamps | undefined,
  ): MealPhotoDisplayStamp | undefined =>
    mealPhotoPresentationStamp(photo, meal, given, original);
  expect(display(undefined)).toEqual({ status: 'preparing' });
  expect(display(state({ retired: stamp }))).toEqual({ status: 'failed' });
  const request = mealPhotoStampRequest(photo, meal);
  expect(request).toBeDefined();
  const displayed = display(state({ [photo.id]: stamp }));
  expect(displayed).toEqual({ ...stamp, version: request?.key });
  expect(displayed).not.toBe(stamp);
  expect(display({ ...state(null), pending: false, failed: true })).toEqual({
    status: 'failed',
  });
  expect(mealPhotoPresentationStamp(photo, meal, undefined, undefined)).toEqual(
    {
      status: 'missing',
    },
  );
});

test('declines an untrusted time and distinguishes imported time plus the stored offset', () => {
  const unknown = { ...photo, capturedAt: 'not-a-timestamp' };
  expect(
    mealPhotoPresentationStamp(
      photo,
      { ...meal, occurredAt: '' },
      undefined,
      original,
    ),
  ).toBeUndefined();
  expect(formatMealPhotoTime(unknown)).toBeNull();
  expect(formatMealPhotoTime(photo)).toMatch(/사진 촬영 시각.*UTC\+09:00/);
  expect(
    formatMealPhotoTime({
      ...photo,
      timeSource: 'imported',
      utcOffsetMinutes: -210,
    }),
  ).toMatch(/사진 등록 시각.*UTC-03:30/);
});
