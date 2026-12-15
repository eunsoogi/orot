import { recordMealPhotoExclusions } from '@orot/storage';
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
