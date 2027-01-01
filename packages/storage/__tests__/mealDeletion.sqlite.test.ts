import {
  deleteMealRows,
  finalizeLegacyMealDeletions,
  findExcludedMealPhotos,
  insertMeal,
  listMealsForLocalDate,
  listRetainedMealPhotoIds,
  readMeal,
  recordMealPhotoExclusions,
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
  it('keeps a legacy marked meal hidden and its photos and duplicate key reserved until final cleanup', async () => {
    const { database, close } = await migrated();
    try {
      const photos = [photo('meal', 0, hash('a'))];
      const meal = { ...mealWith('meal', photos), menuItems: [food()] };
      await insertMeal(database, meal, photos);
      await database.execute('UPDATE meal_entries SET deleted_at = ? WHERE id = ?', [
        '2026-12-07T06:01:00.000Z',
        'meal',
      ]);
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
      expect(await readMeal(database, 'meal')).toBeNull();
    } finally {
      close();
    }
  });

  it('removes rows on commit, returns photo ids for file removal and releases the duplicate key', async () => {
    const { database, close } = await migrated();
    try {
      const photos = [photo('meal', 0, hash('a')), photo('meal', 1, hash('b'))];
      await insertMeal(database, mealWith('meal', photos), photos);
      let removed: string[] = [];
      await database.transaction(async (transaction) => {
        removed = await deleteMealRows(transaction, ['meal']);
      });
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

  it('finishes all legacy marked deletions regardless of time and preserves an active meal', async () => {
    const { database, close } = await migrated();
    try {
      const activePhoto = photo('active', 0, hash('c'));
      for (const item of [photo('old', 0, hash('a')), photo('new', 0, hash('b')), activePhoto]) {
        const photos = [item];
        await insertMeal(database, mealWith(item.mealId, photos), photos);
      }
      for (const [id, at] of [
        ['old', '2026-12-07T06:01:00.000Z'],
        ['new', '2026-12-07T06:09:00.000Z'],
      ]) {
        await database.execute('UPDATE meal_entries SET deleted_at = ? WHERE id = ?', [at, id]);
      }
      await finalizeLegacyMealDeletions(database, () => {});
      expect(await readMeal(database, 'old', { includePendingDeletion: true })).toBeNull();
      expect(await readMeal(database, 'new', { includePendingDeletion: true })).toBeNull();
      expect(await readMeal(database, 'active')).not.toBeNull();
      expect(await listRetainedMealPhotoIds(database)).toEqual([activePhoto.id]);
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
