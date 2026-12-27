import { runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDietRepository } from '../dietRepository';
import { mealIdsFor } from '../dietRegistration';
import type { MealPhotoStampRequest } from '../mealPhotoNative';
import {
  mealPhotoStampKey,
  mealPhotoStampRequest,
  MEAL_PHOTO_STAMP_FORMAT_VERSION,
  stampMealPhotos,
} from '../mealPhotoStamps';
import { withMealPhotoStamps } from '../stampedDietRepository';
import { fakeNative, preparedPhoto } from '../testSupport/dietTestSupport';

/** Synthetic meals only: ids, hashes and times are made up for tests. */
const now = '2026-12-07T06:00:00.000Z';
const lunchAt = '2026-12-07T03:34:10.000Z';
const lunchText = '12:34\n2026년 12월 7일';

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

test('the versioned key binds the photo id and exact persisted meal time and locale', () => {
  const photo = preparedPhoto('1', '2026-12-06T23:59:00.000Z');
  const meal = { occurredAt: lunchAt, utcOffsetMinutes: 540 };
  const korean = mealPhotoStampRequest(photo, meal, 'ko-KR')!;
  expect(korean.text).toBe(lunchText);
  expect(JSON.parse(korean.key)).toEqual([
    MEAL_PHOTO_STAMP_FORMAT_VERSION,
    photo.id,
    lunchAt,
    540,
    'ko-KR',
    lunchText,
  ]);
  expect(MEAL_PHOTO_STAMP_FORMAT_VERSION).toBe(3);
  expect(mealPhotoStampRequest(photo, meal, 'en-US')?.key).not.toBe(korean.key);
  expect(mealPhotoStampKey(photo, meal)).toBe(korean.key);
  expect(mealPhotoStampKey(photo, { ...meal, utcOffsetMinutes: 0 })).not.toBe(
    korean.key,
  );
  expect(mealPhotoStampKey(photo, { ...meal, occurredAt: '' })).toBeUndefined();
});

test('a meal of 100 photos is stamped in small native calls that cover every photo', async () => {
  const fake = fakeNative();
  const photos = Array.from({ length: 100 }, () => preparedPhoto('1'));
  fake.store(...photos.map(photo => photo.id));
  const results = await stampMealPhotos(fake.native, photos, {
    occurredAt: lunchAt,
    utcOffsetMinutes: 540,
  });
  const calls = jest.mocked(fake.native.ensureStampedPhotos).mock.calls;
  expect(Math.max(...calls.map(([requests]) => requests.length))).toBe(5);
  expect(Object.keys(results).sort()).toEqual(photos.map(p => p.id).sort());
});

test('saving stamps every photo with its own exact source key', async () => {
  const context = await setup();
  try {
    const { mealId, photos } = await saveLunch(context);
    const ensure = context.native.ensureStampedPhotos as jest.Mock;
    expect(ensure).toHaveBeenCalledTimes(1);
    const requests = requestsOf(ensure.mock.calls[0]!);
    expect(requests.map(request => request.id)).toEqual(
      photos.map(photo => photo.id),
    );
    // Photos can have identical pixels but still need distinct cache identity.
    expect(new Set(requests.map(request => request.text))).toEqual(
      new Set([lunchText]),
    );
    expect(new Set(requests.map(request => request.key)).size).toBe(
      photos.length,
    );
    const stored = await context.repository.readMeal(mealId);
    expect(requests.map(request => request.key)).toEqual(
      stored!.photos.map(photo => mealPhotoStampKey(photo, stored!.meal)),
    );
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

test('only the newly added photo is stamped, with the saved meal time', async () => {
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
        key: mealPhotoStampKey(
          stored!.photos.find(photo => photo.id === added.id)!,
          stored!.meal,
        ),
      },
    ]);
    expect(stored!.photos).toHaveLength(2);
  } finally {
    context.close();
  }
});

test('committed time edits and restores select the new exact key without mutating capture metadata', async () => {
  const context = await setup();
  try {
    const { mealId } = await saveLunch(context);
    const ensure = jest.mocked(context.native.ensureStampedPhotos);
    const stored = (await context.repository.readMeal(mealId))!;
    const photo = stored.photos[1]!;
    const priorKey = mealPhotoStampKey(photo, stored.meal);
    const captureBefore = { ...photo };
    const legacyKey = JSON.stringify([1, lunchAt, 540, 'ko-KR']);

    await context.repository.updateMeal({
      ...stored.meal,
      slot: 'dinner',
      slotSource: 'manual',
      partySize: 2,
      menuItems: [],
    });
    const editedAt = '2026-12-07T00:10:00.000Z';
    await context.repository.updateMeal({
      ...(await context.repository.readMeal(mealId))!.meal,
      occurredAt: editedAt,
      timeSource: 'manual',
    });
    expect(ensure).toHaveBeenCalledTimes(1);

    // Stale pixels and a failed selected preparation never undo the confirmed edit.
    context.stamps.set(photo.id, legacyKey);
    ensure.mockRejectedValueOnce(new Error('render failed'));
    const edited = (await context.repository.readMeal(mealId))!;
    const currentKey = mealPhotoStampKey(photo, edited.meal);
    expect(currentKey).not.toBe(priorKey);
    expect(edited.photos[1]).toEqual(captureBefore);
    await expect(
      context.repository.stampedPhotos(edited, photo.id),
    ).rejects.toThrow('render failed');
    expect(context.stamps.get(photo.id)).toBe(legacyKey);
    expect((await context.repository.readMeal(mealId))!.meal.occurredAt).toBe(
      editedAt,
    );

    const result = await context.repository.stampedPhotos(edited, photo.id);
    expect(result).toEqual({
      [photo.id]: { status: 'ready', stamped: 'file:///s/' + photo.id },
    });
    expect(requestsOf(ensure.mock.calls.at(-1)!)).toEqual([
      { id: photo.id, text: '09:10\n2026년 12월 7일', key: currentKey },
    ]);
    expect(context.stamps.get(photo.id)).toBe(currentKey);
    await context.repository.updateMeal(stored.meal);
    const restored = (await context.repository.readMeal(mealId))!;
    await context.repository.stampedPhotos(restored, photo.id);
    expect(context.stamps.get(photo.id)).toBe(priorKey);
    expect(restored.photos[1]).toEqual(captureBefore);
  } finally {
    context.close();
  }
});
