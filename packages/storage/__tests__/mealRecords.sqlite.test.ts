import {
  addMealPhotos,
  findRegisteredMealPhotos,
  hasAnyMeal,
  insertMeal,
  listMealLocalDates,
  listMealsForLocalDate,
  MealLastPhotoError,
  MealNotFoundError,
  MealPhotoAlreadyRegisteredError,
  MealPhotoLimitError,
  moveMealPhoto,
  readMeal,
  removeMealPhoto,
  setMealMenuRecognition,
  updateMeal,
  runMigrations,
} from '../src';
import { openSqliteTestDatabase } from './sqliteTestDatabase';
import { createdAt, food, hash, mealWith, photo } from './mealStorageSupport';

async function migrated() {
  const fixture = openSqliteTestDatabase(':memory:');
  await runMigrations(fixture.database);
  return fixture;
}

describe('meal records', () => {
  it('saves a meal with photos and lists a day in time order regardless of slot', async () => {
    const { database, close } = await migrated();
    try {
      const lunchPhotos = [photo('lunch', 0, hash('a')), photo('lunch', 1, hash('b'))];
      const lunch = {
        ...mealWith('lunch', lunchPhotos),
        slot: 'snack' as const,
        slotSource: 'manual' as const,
      };
      const breakfastPhotos = [
        photo('breakfast', 0, hash('c'), { capturedAt: '2026-12-06T23:10:00.000Z' }),
      ];
      await insertMeal(database, lunch, lunchPhotos);
      await insertMeal(database, mealWith('breakfast', breakfastPhotos), breakfastPhotos);
      const day = await listMealsForLocalDate(database, '2026-12-07');
      expect(day.map((item) => item.meal.id)).toEqual(['breakfast', 'lunch']);
      expect(day[1]!.photos.map((item) => item.contentHash)).toEqual([hash('a'), hash('b')]);
      expect(day[1]!.meal).toMatchObject({ slot: 'snack', partySize: null, menuItems: [] });
      expect(await listMealLocalDates(database, '2026-12-01', '2026-12-31')).toEqual([
        '2026-12-07',
      ]);
      expect(await hasAnyMeal(database)).toBe(true);
    } finally {
      close();
    }
  });

  it('refuses a photo already registered and points to its meal without writing anything', async () => {
    const { database, close } = await migrated();
    try {
      const first = [photo('first', 0, hash('a'), { assetLocalId: 'asset-1' })];
      await insertMeal(database, mealWith('first', first), first);
      const again = [photo('second', 0, hash('a'))];
      await expect(insertMeal(database, mealWith('second', again), again)).rejects.toMatchObject({
        name: 'MealPhotoAlreadyRegisteredError',
        mealId: 'first',
        pendingDeletion: false,
      });
      const sameAsset = [photo('third', 0, hash('d'), { assetLocalId: 'asset-1' })];
      await expect(
        insertMeal(database, mealWith('third', sameAsset), sameAsset),
      ).rejects.toBeInstanceOf(MealPhotoAlreadyRegisteredError);
      expect(await readMeal(database, 'second')).toBeNull();
      expect(await readMeal(database, 'third')).toBeNull();
      expect(
        await findRegisteredMealPhotos(database, { contentHashes: [hash('a'), hash('z')] }),
      ).toEqual({
        contentHashes: new Set([hash('a')]),
        assetLocalIds: new Set(['asset-1']),
      });
    } finally {
      close();
    }
  });

  it('never creates a meal without photos and keeps at most five', async () => {
    const { database, close } = await migrated();
    try {
      await expect(
        insertMeal(database, mealWith('empty', [photo('empty', 0, hash('a'))]), []),
      ).rejects.toThrow();
      const photos = [0, 1, 2, 3, 4].map((order) => photo('full', order, hash(String(order))));
      await insertMeal(database, mealWith('full', photos), photos);
      await expect(
        addMealPhotos(database, 'full', [photo('full', 5, hash('9'))]),
      ).rejects.toBeInstanceOf(MealPhotoLimitError);
      const removed = await removeMealPhoto(database, 'full', photos[0]!.id);
      expect(removed.id).toBe(photos[0]!.id);
      const left = (await readMeal(database, 'full'))!.photos;
      expect(left.map((item) => item.order)).toEqual([0, 1, 2, 3]);
      expect(left[0]!.contentHash).toBe(hash('1'));
      await moveMealPhoto(database, 'full', left[3]!.id, 0);
      expect((await readMeal(database, 'full'))!.photos[0]!.contentHash).toBe(hash('4'));
    } finally {
      close();
    }
  });

  it('refuses to remove the last photo so a meal is deleted instead', async () => {
    const { database, close } = await migrated();
    try {
      const photos = [photo('only', 0, hash('a'))];
      await insertMeal(database, mealWith('only', photos), photos);
      await expect(removeMealPhoto(database, 'only', photos[0]!.id)).rejects.toBeInstanceOf(
        MealLastPhotoError,
      );
      expect((await readMeal(database, 'only'))!.photos).toHaveLength(1);
    } finally {
      close();
    }
  });

  it('updates the summary without touching photos and moves a meal to its new local day', async () => {
    const { database, close } = await migrated();
    try {
      const photos = [photo('meal', 0, hash('a'))];
      const meal = mealWith('meal', photos);
      await insertMeal(database, meal, photos);
      await updateMeal(database, {
        ...meal,
        occurredAt: '2026-12-05T10:00:00.000Z',
        timeSource: 'manual',
        partySize: 3,
        menuItems: [food()],
        updatedAt: createdAt,
      });
      expect(await listMealsForLocalDate(database, '2026-12-07')).toEqual([]);
      const moved = await listMealsForLocalDate(database, '2026-12-05');
      expect(moved[0]!.meal).toMatchObject({ partySize: 3, timeSource: 'manual' });
      expect(moved[0]!.photos).toHaveLength(1);
      await setMealMenuRecognition(database, 'meal', { status: 'running', startedAt: createdAt });
      expect((await readMeal(database, 'meal'))!.menuRecognition).toEqual({
        status: 'running',
        startedAt: createdAt,
      });
      expect((await readMeal(database, 'meal'))!.meal.menuItems).toHaveLength(1);
      await expect(updateMeal(database, { ...meal, id: 'missing' })).rejects.toBeInstanceOf(
        MealNotFoundError,
      );
    } finally {
      close();
    }
  });
});
