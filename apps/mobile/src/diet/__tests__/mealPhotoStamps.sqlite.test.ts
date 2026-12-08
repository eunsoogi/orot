import { runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDietRepository } from '../dietRepository';
import { mealIdsFor } from '../dietRegistration';
import { formatMealTimestamp } from '../dietFormat';
import { dietErrorMessage } from '../mealPhotoAdd';
import type { MealPhotoStampRequest } from '../mealPhotoNative';
import {
  mealPhotoStampKey,
  mealStampChanged,
  MEAL_PHOTO_STAMP_FORMAT_VERSION,
} from '../mealPhotoStamps';
import { withMealPhotoStamps } from '../stampedDietRepository';
import { fakeNative, preparedPhoto } from '../testSupport/dietTestSupport';

/** Synthetic meals only: ids, hashes and times are made up for tests. */
const now = '2026-12-07T06:00:00.000Z';
const lunchAt = '2026-12-07T03:34:10.000Z';
/** 12:34 at +09:00 in the on-screen format; the exact text depends on the host ICU data. */
const lunchText = formatMealTimestamp(lunchAt, 540);

async function setup(overrides: Parameters<typeof fakeNative>[0] = {}) {
  const connection = openSqliteTestDatabase(':memory:');
  await runMigrations(connection.database);
  const fake = fakeNative(overrides);
  const repository = withMealPhotoStamps(
    createDietRepository(async () => connection.database, fake.native),
    fake.native,
  );
  return { ...fake, repository, close: connection.close };
}

function requestsOf(call: unknown[]): MealPhotoStampRequest[] {
  return [...(call[0] as MealPhotoStampRequest[])];
}

async function saveLunch(
  context: Awaited<ReturnType<typeof setup>>,
  count = 3,
) {
  const photos = Array.from({ length: count }, (_, index) =>
    preparedPhoto(String(index + 1), lunchAt),
  );
  context.store(...photos.map(photo => photo.id));
  const drafts = [{ key: photos[0]!.id, photos }];
  const result = await context.repository.saveDrafts(
    drafts,
    mealIdsFor(drafts),
    now,
  );
  if (result.status !== 'saved') throw new Error('not saved');
  return { mealId: result.mealIds[0]!, photos };
}

test('the stamp key names the time, offset, language and format version only', () => {
  const meal = { occurredAt: lunchAt, utcOffsetMinutes: 540 };
  expect(JSON.parse(mealPhotoStampKey(meal, 'ko-KR'))).toEqual([
    MEAL_PHOTO_STAMP_FORMAT_VERSION,
    lunchAt,
    540,
    'ko-KR',
  ]);
  expect(mealPhotoStampKey(meal, 'en-US')).not.toBe(
    mealPhotoStampKey(meal, 'ko-KR'),
  );
  expect(mealStampChanged(meal, { ...meal })).toBe(false);
  expect(mealStampChanged(meal, { ...meal, utcOffsetMinutes: 0 })).toBe(true);
  expect(
    mealStampChanged(meal, { ...meal, occurredAt: '2026-12-07T00:10:00.000Z' }),
  ).toBe(true);
});

test('saving stamps every photo of the meal with the meal time before the row is written', async () => {
  const context = await setup();
  try {
    const { mealId, photos } = await saveLunch(context);
    const ensure = context.native.ensureStampedPhotos as jest.Mock;
    expect(ensure).toHaveBeenCalledTimes(1);
    const requests = requestsOf(ensure.mock.calls[0]!);
    expect(requests.map(request => request.id)).toEqual(
      photos.map(photo => photo.id),
    );
    // One meal, one time: all photos carry the same text and key.
    expect(new Set(requests.map(request => request.text))).toEqual(
      new Set([lunchText]),
    );
    expect(new Set(requests.map(request => request.key)).size).toBe(1);
    const stored = await context.repository.readMeal(mealId);
    expect(requests[0]!.key).toBe(mealPhotoStampKey(stored!.meal));
    await expect(context.repository.stampedPhotos(stored!)).resolves.toEqual(
      Object.fromEntries(
        photos.map(photo => [
          photo.id,
          { status: 'ready', stamped: `file:///s/${photo.id}` },
        ]),
      ),
    );
  } finally {
    context.close();
  }
});

test('a photo that cannot be stamped fails the save, keeps no meal and discards the new files', async () => {
  const context = await setup({
    ensureStampedPhotos: jest.fn(
      async (requests: readonly MealPhotoStampRequest[]) =>
        Object.fromEntries(
          requests.map(({ id }, index) => [
            id,
            index === 1
              ? { status: 'failed' as const, reason: 'failed' as const }
              : { status: 'ready' as const, stamped: `file:///s/${id}` },
          ]),
        ),
    ),
  });
  try {
    const caught = await saveLunch(context).catch((error: unknown) => error);
    expect(dietErrorMessage(caught)).toBe('저장하지 못했어요.');
    const day = await context.repository.loadDay('2026-12-07', {
      from: '2026-12-07',
      to: '2026-12-13',
    });
    expect(day.meals).toEqual([]);
    expect(context.files.size).toBe(0);
  } finally {
    context.close();
  }
});

test('a full device during stamping shows the storage message', async () => {
  const context = await setup({
    ensureStampedPhotos: jest.fn(
      async (requests: readonly MealPhotoStampRequest[]) =>
        Object.fromEntries(
          requests.map(({ id }) => [
            id,
            { status: 'failed' as const, reason: 'storage_full' as const },
          ]),
        ),
    ),
  });
  try {
    const caught = await saveLunch(context, 1).catch((error: unknown) => error);
    expect((caught as { code?: string }).code).toBe('MEAL_PHOTO_STORAGE_FULL');
  } finally {
    context.close();
  }
});

test('added photos are stamped with the existing meal time; a failure adds nothing', async () => {
  const context = await setup();
  try {
    const { mealId } = await saveLunch(context, 1);
    const added = preparedPhoto('9', '2026-12-07T05:00:00.000Z');
    context.store(added.id);
    await context.repository.addPhotos(mealId, [added]);
    const ensure = context.native.ensureStampedPhotos as jest.Mock;
    const stored = await context.repository.readMeal(mealId);
    expect(requestsOf(ensure.mock.calls[1]!)).toEqual([
      {
        id: added.id,
        text: lunchText,
        key: mealPhotoStampKey(stored!.meal),
      },
    ]);
    expect(stored!.photos).toHaveLength(2);

    const failing = preparedPhoto('8', lunchAt);
    context.store(failing.id);
    ensure.mockResolvedValueOnce({ [failing.id]: { status: 'missing' } });
    await expect(
      context.repository.addPhotos(mealId, [failing]),
    ).rejects.toThrow();
    expect((await context.repository.readMeal(mealId))!.photos).toHaveLength(2);
    expect(context.files.has(failing.id)).toBe(false);
  } finally {
    context.close();
  }
});

test('changing the meal time restamps every photo; slot, menu and party edits do not', async () => {
  const context = await setup();
  try {
    const { mealId, photos } = await saveLunch(context);
    const ensure = context.native.ensureStampedPhotos as jest.Mock;
    const stored = (await context.repository.readMeal(mealId))!;

    await context.repository.updateMeal({
      ...stored.meal,
      slot: 'dinner',
      slotSource: 'manual',
      partySize: 2,
      menuItems: [],
    });
    expect(ensure).toHaveBeenCalledTimes(1);

    const fixed = {
      ...(await context.repository.readMeal(mealId))!.meal,
      occurredAt: '2026-12-07T00:10:00.000Z',
      timeSource: 'manual' as const,
    };
    await context.repository.updateMeal(fixed);
    expect(ensure).toHaveBeenCalledTimes(2);
    const requests = requestsOf(ensure.mock.calls[1]!);
    expect(requests.map(request => request.id)).toEqual(
      photos.map(photo => photo.id),
    );
    expect(new Set(requests.map(request => request.text))).toEqual(
      new Set([formatMealTimestamp('2026-12-07T00:10:00.000Z', 540)]),
    );
    for (const photo of photos)
      expect(context.stamps.get(photo.id)).toBe(mealPhotoStampKey(fixed));

    // A failed restamp keeps the corrected time; the copies are drawn again on the next view.
    ensure.mockRejectedValueOnce(new Error('render failed'));
    const restored = {
      ...fixed,
      occurredAt: lunchAt,
      timeSource: 'exif' as const,
    };
    await expect(
      context.repository.updateMeal(restored),
    ).resolves.toBeUndefined();
    expect((await context.repository.readMeal(mealId))!.meal.occurredAt).toBe(
      lunchAt,
    );
    for (const photo of photos)
      expect(context.stamps.get(photo.id)).not.toBe(
        mealPhotoStampKey(restored),
      );
  } finally {
    context.close();
  }
});
