import {
  commitMealDeletion,
  commitMealDeletionsMarkedBefore,
  markMealDeleted,
  recordMealPhotoExclusions,
  undoMealDeletion,
} from '@orot/storage';
import { scanDay } from '../dayPhotoLibrary';
import { mealPhotoNative, type DayPhoto } from '../mealPhotoNative';
import { deferred } from '../testSupport/dayClassificationSupport';
import { fakeNative, hashOf } from '../testSupport/dietTestSupport';
import {
  cleanJpeg,
  lookupFixture,
  lookupNow,
} from '../testSupport/mealMenuRecognitionTestSupport';

jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

test('scanDay pre-filters registered and excluded asset IDs before native decoding', async () => {
  const f = await lookupFixture();
  try {
    const meal = await f.addMeal('meal-registered');
    await f.database.execute(
      'UPDATE meal_photos SET asset_local_id = ? WHERE id = ?',
      ['registered-asset', meal.photos[0]!.id],
    );
    await recordMealPhotoExclusions(
      f.database,
      [
        {
          assetLocalId: 'excluded-asset',
          contentHash: hashOf('excluded-asset'),
          localDate: '2026-12-07',
        },
      ],
      lookupNow,
    );
    const { native } = fakeNative();
    jest.mocked(native.dayPhotos).mockResolvedValue({
      access: 'full',
      ids: [
        'registered-asset',
        'excluded-asset',
        'copy-of-registered',
        'fresh-1',
      ],
    });
    const decodedIds: string[] = [];
    native.dayPhotoPreviews = jest.fn(async (ids: readonly string[]) => {
      decodedIds.push(...ids);
      return ids.map((id, i) => ({
        assetLocalId: id,
        assetAt: lookupNow,
        contentHash:
          id === 'copy-of-registered'
            ? meal.photos[0]!.contentHash
            : hashOf(id),
        jpeg: cleanJpeg(i),
      }));
    });
    jest.mocked(mealPhotoNative).mockReturnValue(native);

    const db = async () => f.database;
    const normal = await scanDay(
      '2026-12-07',
      false,
      new AbortController().signal,
      db,
    );
    expect(decodedIds).toEqual(['copy-of-registered', 'fresh-1']);
    expect(native.dayPhoto).not.toHaveBeenCalled();
    expect(normal.fresh.map(p => p.assetLocalId)).toEqual(['fresh-1']);
    expect([normal.registered, normal.skipped, normal.failed]).toEqual([
      2, 1, 0,
    ]);

    decodedIds.length = 0;
    const rescan = await scanDay(
      '2026-12-07',
      true,
      new AbortController().signal,
      db,
    );
    expect(decodedIds).toEqual([
      'excluded-asset',
      'copy-of-registered',
      'fresh-1',
    ]);
    expect(rescan.fresh.map(p => p.assetLocalId)).toEqual([
      'excluded-asset',
      'fresh-1',
    ]);
    expect(rescan.skipped).toBe(0);
  } finally {
    f.close();
  }
});

test('scanDay aborts batched native previews and notifies native cancellation', async () => {
  const f = await lookupFixture();
  try {
    const { native } = fakeNative();
    const ids = Array.from({ length: 24 }, (_, i) => `p-${i}`);
    jest.mocked(native.dayPhotos).mockResolvedValue({ access: 'full', ids });
    const pending = deferred<DayPhoto[]>();
    const cancelNative = jest.fn(async () => {});
    native.dayPhotoPreviews = jest.fn(() => pending.promise);
    native.cancelDayPhotoPreviews = cancelNative;
    jest.mocked(mealPhotoNative).mockReturnValue(native);

    const controller = new AbortController();
    const run = scanDay(
      '2026-12-07',
      false,
      controller.signal,
      async () => f.database,
    );
    await new Promise(resolve => setTimeout(resolve, 10));
    controller.abort();
    pending.resolve([]);
    await expect(run).rejects.toThrow('Cancelled');
    expect(cancelNative).toHaveBeenCalledTimes(1);
    expect(native.dayPhotoPreviews).toHaveBeenCalledTimes(1);
  } finally {
    f.close();
  }
});

test('final deletion releases older scan exclusions, but pending and restored meals stay registered', async () => {
  const f = await lookupFixture();
  try {
    const deleted = await f.addMeal('meal-deleted');
    const active = await f.addMeal('meal-active');
    const shared = await f.addMeal('meal-shared');
    const newer = await f.addMeal('meal-newer-exclusion');
    const { native } = fakeNative();
    const deletedHash = deleted.photos[0]!.contentHash;
    await f.database.execute(
      'UPDATE meal_photos SET asset_local_id = ? WHERE id = ?',
      ['deleted-original', deleted.photos[0]!.id],
    );
    await f.database.execute(
      'UPDATE meal_photos SET asset_local_id = ? WHERE id = ?',
      ['active-original', active.photos[0]!.id],
    );
    await f.database.execute(
      'UPDATE meal_photos SET asset_local_id = ? WHERE id = ?',
      ['newer-original', newer.photos[0]!.id],
    );
    await f.database.execute(
      'UPDATE meal_photos SET asset_local_id = ? WHERE id = ?',
      ['shared-original', shared.photos[0]!.id],
    );
    const day = '2026-12-07';
    await recordMealPhotoExclusions(
      f.database,
      [
        { assetLocalId: 'deleted-original', contentHash: null, localDate: day },
        { assetLocalId: null, contentHash: deletedHash, localDate: day },
        {
          assetLocalId: 'shared-original',
          contentHash: active.photos[0]!.contentHash,
          localDate: day,
        },
        {
          assetLocalId: 'unrelated-original',
          contentHash: null,
          localDate: day,
        },
      ],
      '2026-12-07T05:59:00.000Z',
    );
    const marked = '2026-12-07T06:02:00.000Z';
    await recordMealPhotoExclusions(
      f.database,
      [{ assetLocalId: 'newer-original', contentHash: null, localDate: day }],
      '2026-12-07T06:01:00.000Z',
    );
    jest.mocked(native.dayPhotos).mockResolvedValue({
      access: 'limited',
      ids: [
        'deleted-original',
        'active-original',
        'newer-original',
        'shared-original',
        'unrelated-original',
        'fresh-original',
      ],
    });
    native.dayPhotoPreviews = jest.fn(async (ids: readonly string[]) =>
      ids.map((id, i) => ({
        assetLocalId: id,
        assetAt: lookupNow,
        contentHash: id === 'deleted-original' ? deletedHash : hashOf(id),
        jpeg: cleanJpeg(i),
      })),
    );
    jest.mocked(mealPhotoNative).mockReturnValue(native);
    const scan = async () => {
      const result = await scanDay(
        day,
        false,
        new AbortController().signal,
        async () => f.database,
      );
      return result.fresh.map(p => p.assetLocalId);
    };
    await markMealDeleted(f.database, 'meal-deleted', marked);
    expect(await scan()).toEqual(['fresh-original']);
    await undoMealDeletion(f.database, 'meal-deleted');
    expect(await commitMealDeletion(f.database, 'meal-deleted')).toEqual([]);
    expect(await scan()).toEqual(['fresh-original']);
    await markMealDeleted(f.database, 'meal-deleted', marked);
    await markMealDeleted(f.database, 'meal-newer-exclusion', marked);
    await markMealDeleted(f.database, 'meal-shared', marked);
    expect(
      await commitMealDeletionsMarkedBefore(f.database, lookupNow),
    ).toEqual([]);
    expect(await scan()).toEqual(['fresh-original']);
    // Release the expired deletions using the same durable storage operation as cold recovery.
    expect(
      await commitMealDeletionsMarkedBefore(f.database, marked),
    ).toHaveLength(3);
    expect(await scan()).toEqual(['deleted-original', 'fresh-original']);
    // The cross-key intent still belongs to the active meal. Drop it only as that last owner goes.
    await markMealDeleted(f.database, 'meal-active', marked);
    expect(await commitMealDeletion(f.database, 'meal-active')).toHaveLength(1);
    expect(await scan()).toEqual([
      'deleted-original',
      'active-original',
      'shared-original',
      'fresh-original',
    ]);
  } finally {
    f.close();
  }
});
