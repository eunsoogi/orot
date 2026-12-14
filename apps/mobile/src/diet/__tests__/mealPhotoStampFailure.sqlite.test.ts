import { runMigrations } from '@orot/storage';
import { NativeModules } from 'react-native';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDietRepository } from '../dietRepository';
import { mealIdsFor } from '../dietRegistration';
import type {
  MealPhotoImportFailure,
  MealPhotoStampRequest,
} from '../mealPhotoNative';
import { mealPhotoStampKey } from '../mealPhotoStamps';
import type { MealDraft } from '../mealRegistration';
import { withMealPhotoStamps } from '../stampedDietRepository';
import { fakeNative, preparedPhoto } from '../testSupport/dietTestSupport';

/**
 * SPEC 3.1.1 (AC-1a to AC-1e): stamping comes after the save and never undoes it. Synthetic
 * meals only: ids, hashes and times are made up for tests.
 */
const now = '2026-12-07T12:00:00.000Z';
const range = { from: '2026-12-07', to: '2026-12-13' };

const report = jest.fn();
beforeEach(() => {
  report.mockClear();
  NativeModules.OrotProviderDiagnostics = { report };
});
afterEach(() => {
  delete NativeModules.OrotProviderDiagnostics;
});

async function setup(waitMs?: number) {
  const connection = openSqliteTestDatabase(':memory:');
  await runMigrations(connection.database);
  const fake = fakeNative();
  const repository = withMealPhotoStamps(
    createDietRepository(async () => connection.database, fake.native),
    fake.native,
    waitMs,
  );
  const ensure = jest.mocked(fake.native.ensureStampedPhotos);
  const works = ensure.getMockImplementation()!;
  /** Stamping fails with `reason` for the listed ids and works for the rest. */
  const failFor = (ids: readonly string[], reason: MealPhotoImportFailure) =>
    ensure.mockImplementation(async requests => {
      const results = await works(
        requests.filter(({ id }) => !ids.includes(id)),
      );
      for (const { id } of requests)
        if (ids.includes(id)) results[id] = { status: 'failed', reason };
      return results;
    });
  return { ...fake, repository, ensure, failFor, close: connection.close };
}

type Context = Awaited<ReturnType<typeof setup>>;

/** Three meals hours apart with two photos each. */
function threeMeals(context: Context): MealDraft[] {
  return ['01', '05', '09'].map((hour, meal) => {
    const photos = [0, 1].map(index =>
      preparedPhoto(
        String(meal * 2 + index),
        `2026-12-07T${hour}:0${index}:00.000Z`,
      ),
    );
    context.store(...photos.map(photo => photo.id));
    return { key: photos[0]!.id, photos };
  });
}

test('one photo that cannot be stamped keeps all three meals, their files and no notice', async () => {
  const context = await setup();
  try {
    const other = preparedPhoto('f', '2026-12-06T03:00:00.000Z');
    context.store(other.id);
    const otherDrafts = [{ key: other.id, photos: [other] }];
    await context.repository.saveDrafts(
      otherDrafts,
      mealIdsFor(otherDrafts),
      now,
    );

    const drafts = threeMeals(context);
    const ids = drafts.flatMap(draft => draft.photos.map(photo => photo.id));
    context.failFor([ids[3]!], 'failed');
    const result = await context.repository.saveDrafts(
      drafts,
      mealIdsFor(drafts),
      now,
    );

    expect(result.status).toBe('saved');
    const day = await context.repository.loadDay('2026-12-07', range);
    expect(day.meals.map(stored => stored.photos.length)).toEqual([2, 2, 2]);
    expect(context.native.discardPhotos).not.toHaveBeenCalled();
    for (const id of [...ids, other.id])
      expect(context.files.has(id)).toBe(true);
    expect(context.stamps.has(ids[3]!)).toBe(false);
    expect(context.stamps.has(ids[2]!)).toBe(true);
    expect(context.repository.stampNotices.takeStorageFull()).toBe(false);

    // The next detail opening draws the missing copy with the saved meal time.
    context.failFor([], 'failed');
    const stored = day.meals.find(meal =>
      meal.photos.some(photo => photo.id === ids[3]),
    )!;
    const results = await context.repository.stampedPhotos(stored);
    expect(results[ids[3]!]).toEqual({
      status: 'ready',
      stamped: `file:///s/${ids[3]}`,
    });
    expect(context.stamps.get(ids[3]!)).toBe(
      mealPhotoStampKey(
        stored.photos.find(photo => photo.id === ids[3]!)!,
        stored.meal,
      ),
    );
  } finally {
    context.close();
  }
});

test('stamping that throws still ends the save as saved', async () => {
  const context = await setup();
  try {
    const drafts = threeMeals(context);
    context.ensure.mockRejectedValue(new Error('render failed'));
    await expect(
      context.repository.saveDrafts(drafts, mealIdsFor(drafts), now),
    ).resolves.toEqual(expect.objectContaining({ status: 'saved' }));
    expect(
      (await context.repository.loadDay('2026-12-07', range)).meals,
    ).toHaveLength(3);
    expect(context.native.discardPhotos).not.toHaveBeenCalled();
  } finally {
    context.close();
  }
});

test('a full device keeps the save and reports the storage notice exactly once', async () => {
  const context = await setup();
  try {
    const drafts = threeMeals(context);
    context.failFor(
      drafts.flatMap(draft => draft.photos.map(photo => photo.id)),
      'storage_full',
    );
    const result = await context.repository.saveDrafts(
      drafts,
      mealIdsFor(drafts),
      now,
    );
    expect(result.status).toBe('saved');
    expect(context.repository.stampNotices.takeStorageFull()).toBe(true);
    expect(context.repository.stampNotices.takeStorageFull()).toBe(false);
    // Only the kind reaches the opt-in diagnostics, once per save.
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith(
      'storage',
      'meal_photo_stamp',
      'storage_full',
    );
  } finally {
    context.close();
  }
});

test('photos added to a meal stay when stamping fails; only the new photos are stamped', async () => {
  const context = await setup();
  try {
    const drafts = threeMeals(context).slice(0, 1);
    const saved = await context.repository.saveDrafts(
      drafts,
      mealIdsFor(drafts),
      now,
    );
    if (saved.status !== 'saved') throw new Error('not saved');
    const mealId = saved.mealIds[0]!;
    const added = preparedPhoto('a', '2026-12-07T01:30:00.000Z');
    context.store(added.id);
    context.ensure.mockClear();
    context.failFor([added.id], 'storage_full');

    await expect(
      context.repository.addPhotos(mealId, [added]),
    ).resolves.toEqual([]);
    const requests = context.ensure.mock
      .calls[0]![0] as MealPhotoStampRequest[];
    expect(requests.map(request => request.id)).toEqual([added.id]);
    expect((await context.repository.readMeal(mealId))!.photos).toHaveLength(3);
    expect(context.files.has(added.id)).toBe(true);
    expect(context.native.discardPhotos).not.toHaveBeenCalled();
    expect(context.repository.stampNotices.takeStorageFull()).toBe(true);
  } finally {
    context.close();
  }
});

test('stamping that never ends returns the confirmed save after the wait, without a notice', async () => {
  const context = await setup(20);
  try {
    const drafts = threeMeals(context);
    context.ensure.mockReturnValue(new Promise(() => undefined));
    await expect(
      context.repository.saveDrafts(drafts, mealIdsFor(drafts), now),
    ).resolves.toEqual(expect.objectContaining({ status: 'saved' }));
    expect(
      (await context.repository.loadDay('2026-12-07', range)).meals,
    ).toHaveLength(3);
    expect(context.repository.stampNotices.takeStorageFull()).toBe(false);
    expect(report).toHaveBeenCalledWith(
      'storage',
      'meal_photo_stamp',
      'timeout',
    );
    expect(context.native.discardPhotos).not.toHaveBeenCalled();
  } finally {
    context.close();
  }
});

test('a newer save replaces an older full-device notice', async () => {
  const context = await setup();
  try {
    const [first, second] = threeMeals(context);
    context.failFor(
      first!.photos.map(photo => photo.id),
      'storage_full',
    );
    await context.repository.saveDrafts([first!], mealIdsFor([first!]), now);
    await context.repository.saveDrafts([second!], mealIdsFor([second!]), now);
    expect(context.repository.stampNotices.takeStorageFull()).toBe(false);
  } finally {
    context.close();
  }
});
