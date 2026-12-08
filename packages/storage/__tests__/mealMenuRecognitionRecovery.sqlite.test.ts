import {
  clearInterruptedMealMenuRecognitions,
  insertMeal,
  markMealDeleted,
  readMeal,
  runMigrations,
  setMealMenuRecognition,
} from '../src';
import { openSqliteTestDatabase } from './sqliteTestDatabase';
import { createdAt, food, hash, mealWith, photo } from './mealStorageSupport';

describe('interrupted AI menu lookups', () => {
  it('clears only running states at launch and keeps finished results and menus', async () => {
    const { database, close } = openSqliteTestDatabase(':memory:');
    try {
      await runMigrations(database);
      const ids = ['running', 'complete', 'failed', 'pending', 'none'];
      for (const [index, id] of ids.entries()) {
        const photos = [photo(id, 0, hash(String.fromCharCode(97 + index)))];
        await insertMeal(database, { ...mealWith(id, photos), menuItems: [food()] }, photos);
      }
      await setMealMenuRecognition(database, 'running', {
        status: 'running',
        startedAt: createdAt,
      });
      await setMealMenuRecognition(database, 'complete', {
        status: 'complete',
        finishedAt: createdAt,
      });
      await setMealMenuRecognition(database, 'failed', {
        status: 'failed',
        finishedAt: createdAt,
        reason: 'timeout',
      });
      await setMealMenuRecognition(database, 'pending', {
        status: 'running',
        startedAt: createdAt,
      });
      await markMealDeleted(database, 'pending', createdAt);

      expect(await clearInterruptedMealMenuRecognitions(database)).toBe(2);
      expect((await readMeal(database, 'running'))!.menuRecognition).toBeNull();
      expect((await readMeal(database, 'running'))!.meal.menuItems).toHaveLength(1);
      expect(
        (await readMeal(database, 'pending', { includePendingDeletion: true }))!.menuRecognition,
      ).toBeNull();
      expect((await readMeal(database, 'complete'))!.menuRecognition).toEqual({
        status: 'complete',
        finishedAt: createdAt,
      });
      expect((await readMeal(database, 'failed'))!.menuRecognition).toMatchObject({
        reason: 'timeout',
      });
      expect((await readMeal(database, 'none'))!.menuRecognition).toBeNull();
      expect(await clearInterruptedMealMenuRecognitions(database)).toBe(0);
    } finally {
      close();
    }
  });
});
