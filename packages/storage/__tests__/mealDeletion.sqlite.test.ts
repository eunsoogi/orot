import {
  commitMealDeletion,
  commitMealDeletionsMarkedBefore,
  findExcludedMealPhotos,
  insertMeal,
  listMealsForLocalDate,
  listRetainedMealPhotoIds,
  markMealDeleted,
  readMeal,
  recordMealPhotoExclusions,
  undoMealDeletion,
  runMigrations,
} from '../src';
import { openSqliteTestDatabase } from './sqliteTestDatabase';
import { createdAt, food, hash, mealWith, photo } from './mealStorageSupport';

async function migrated() {
  const fixture = openSqliteTestDatabase(':memory:');
  await runMigrations(fixture.database);
  return fixture;
}

describe('meal deletion', () => {
  it('hides a marked meal, restores it on undo and keeps its photos registered until commit', async () => {
    const { database, close } = await migrated();
    try {
      const photos = [photo('meal', 0, hash('a'))];
      const meal = { ...mealWith('meal', photos), menuItems: [food()] };
      await insertMeal(database, meal, photos);
      await markMealDeleted(database, 'meal', '2026-12-07T06:01:00.000Z');
      expect(await listMealsForLocalDate(database, '2026-12-07')).toEqual([]);
      expect((await readMeal(database, 'meal', { includePendingDeletion: true }))!.deletedAt).toBe(
        '2026-12-07T06:01:00.000Z',
      );
      const again = [photo('again', 0, hash('a'))];
      await expect(insertMeal(database, mealWith('again', again), again)).rejects.toMatchObject({
        mealId: 'meal',
        pendingDeletion: true,
      });
      expect(await listRetainedMealPhotoIds(database)).toEqual([photos[0]!.id]);
      await undoMealDeletion(database, 'meal');
      expect((await readMeal(database, 'meal'))!.meal).toEqual(meal);
    } finally {
      close();
    }
  });

  it('removes rows on commit, returns photo ids for file removal and releases the duplicate key', async () => {
    const { database, close } = await migrated();
    try {
      const photos = [photo('meal', 0, hash('a')), photo('meal', 1, hash('b'))];
      await insertMeal(database, mealWith('meal', photos), photos);
      await expect(commitMealDeletion(database, 'meal')).resolves.toEqual([]);
      await markMealDeleted(database, 'meal', '2026-12-07T06:01:00.000Z');
      const removed = await commitMealDeletion(database, 'meal');
      expect(removed.sort()).toEqual(photos.map((item) => item.id).sort());
      expect(await readMeal(database, 'meal', { includePendingDeletion: true })).toBeNull();
      expect(await listRetainedMealPhotoIds(database)).toEqual([]);
      const again = [photo('again', 0, hash('a'))];
      await insertMeal(database, mealWith('again', again), again);
      expect(await readMeal(database, 'again')).not.toBeNull();
    } finally {
      close();
    }
  });

  it('commits only deletions marked at or before the given time', async () => {
    const { database, close } = await migrated();
    try {
      for (const [id, digit] of [
        ['old', 'a'],
        ['new', 'b'],
      ] as const) {
        const photos = [photo(id, 0, hash(digit))];
        await insertMeal(database, mealWith(id, photos), photos);
      }
      await markMealDeleted(database, 'old', '2026-12-07T06:01:00.000Z');
      await markMealDeleted(database, 'new', '2026-12-07T06:09:00.000Z');
      expect(
        await commitMealDeletionsMarkedBefore(database, '2026-12-07T06:05:00.000Z'),
      ).toHaveLength(1);
      expect(await readMeal(database, 'old', { includePendingDeletion: true })).toBeNull();
      expect(await readMeal(database, 'new', { includePendingDeletion: true })).not.toBeNull();
    } finally {
      close();
    }
  });

  it('remembers declined photos by library id or content hash', async () => {
    const { database, close } = await migrated();
    try {
      await recordMealPhotoExclusions(
        database,
        [
          { contentHash: null, assetLocalId: 'asset-1', localDate: '2026-12-07' },
          { contentHash: hash('c'), assetLocalId: null, localDate: '2026-12-07' },
          { contentHash: null, assetLocalId: 'asset-1', localDate: '2026-12-07' },
        ],
        createdAt,
      );
      expect(
        await findExcludedMealPhotos(database, {
          assetLocalIds: ['asset-1', 'asset-2'],
          contentHashes: [hash('c')],
        }),
      ).toEqual({ contentHashes: new Set([hash('c')]), assetLocalIds: new Set(['asset-1']) });
      await expect(
        recordMealPhotoExclusions(
          database,
          [{ contentHash: null, assetLocalId: null, localDate: '2026-12-07' }],
          createdAt,
        ),
      ).rejects.toThrow();
    } finally {
      close();
    }
  });
});
