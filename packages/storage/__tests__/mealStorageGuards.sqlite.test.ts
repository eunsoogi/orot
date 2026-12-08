import { emptyMealNutrients } from '@orot/domain';
import {
  createCustomFood,
  insertMeal,
  moveMealPhoto,
  readCustomFood,
  readMeal,
  runMigrations,
  updateCustomFood,
} from '../src';
import { openSqliteTestDatabase } from './sqliteTestDatabase';
import { createdAt, hash, mealWith, photo } from './mealStorageSupport';

/** Input guards found by QA on #3225; synthetic data only. */
async function migrated() {
  const fixture = openSqliteTestDatabase(':memory:');
  await runMigrations(fixture.database);
  return fixture;
}

const customFood = (name: string) => ({
  id: 'food-1',
  name,
  servingLabel: '1인분',
  servingAmount: null,
  servingUnit: null,
  nutrients: { ...emptyMealNutrients(), energyKcal: 250 },
  source: 'user_custom' as const,
  estimatedBy: null,
  createdAt,
  updatedAt: createdAt,
  lastUsedAt: null,
});

describe('meal storage guards', () => {
  it('refuses to rename a custom food to a name with no searchable characters', async () => {
    const { database, close } = await migrated();
    try {
      await createCustomFood(database, customFood('카레'));
      for (const name of ['---', '()', '[ ]'])
        await expect(updateCustomFood(database, customFood(name))).rejects.toThrow(RangeError);
      expect((await readCustomFood(database, 'food-1'))?.name).toBe('카레');
    } finally {
      close();
    }
  });

  it('refuses photo positions that are not whole numbers', async () => {
    const { database, close } = await migrated();
    try {
      const photos = [photo('meal', 0, hash('a')), photo('meal', 1, hash('b'))];
      await insertMeal(database, mealWith('meal', photos), photos);
      for (const position of [Number.NaN, 0.5, Number.POSITIVE_INFINITY])
        await expect(moveMealPhoto(database, 'meal', photos[1]!.id, position)).rejects.toThrow(
          RangeError,
        );
      expect((await readMeal(database, 'meal'))?.photos.map((item) => item.id)).toEqual(
        photos.map((item) => item.id),
      );
    } finally {
      close();
    }
  });
});
