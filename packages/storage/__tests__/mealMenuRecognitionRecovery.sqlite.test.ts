import { mealLocalDate } from '@orot/domain';
import {
  clearInterruptedMealMenuRecognitions,
  createRecordRepository,
  insertMeal,
  readMeal,
  readMealDay,
  readMealPeriod,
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
      await database.execute('UPDATE meal_entries SET deleted_at = ? WHERE id = ?', [
        createdAt,
        'pending',
      ]);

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

test('a timeout stored by an earlier version keeps the meal, its day and its period readable', async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(database);
    for (const [index, id] of ['earlier', 'other'].entries()) {
      const photos = [photo(id, 0, hash(String.fromCharCode(97 + index)))];
      await insertMeal(database, { ...mealWith(id, photos), menuItems: [food()] }, photos);
    }
    const failed = { status: 'failed', finishedAt: createdAt, reason: 'timeout' };
    // Written as the earlier version left it, not through today's writer.
    await database.execute('UPDATE meal_entries SET menu_recognition_json = ? WHERE id = ?', [
      JSON.stringify(failed),
      'earlier',
    ]);
    const { meal, menuRecognition } = (await readMeal(database, 'earlier'))!;
    expect(menuRecognition).toEqual(failed);
    const date = mealLocalDate(meal.occurredAt, meal.utcOffsetMinutes);
    const day = await readMealDay(database, date, date, date);
    expect(day.meals.map((item) => [item.meal.id, item.menuRecognition])).toEqual([
      ['earlier', failed],
      ['other', null],
    ]);
    const period = await readMealPeriod(database, {
      fromInclusive: '2026-12-01T00:00:00Z',
      toExclusive: '2027-01-01T00:00:00Z',
      limit: 10,
    });
    expect(period.omittedCount).toBe(0);
    expect(period.records.map((item) => item.recognition)).toEqual([failed, null]);
  } finally {
    close();
  }
});

describe('menu auto analysis setting', () => {
  it('stays after the all-local-data wipe, which also works before the table exists', async () => {
    const { database, close } = openSqliteTestDatabase(':memory:');
    try {
      await runMigrations(database);
      await createRecordRepository(database).deleteAllLocalData();
      await database.execute(
        'CREATE TABLE meal_menu_auto_analysis (singleton INTEGER PRIMARY KEY, state TEXT NOT NULL, granted_digest TEXT)',
      );
      await database.execute(
        "INSERT INTO meal_menu_auto_analysis (singleton, state, granted_digest) VALUES (1, 'off', NULL)",
      );
      await createRecordRepository(database).deleteAllLocalData();
      expect(
        (await database.execute('SELECT count(*) AS n FROM meal_menu_auto_analysis')).rows[0]!.n,
      ).toBe(1);
    } finally {
      close();
    }
  });
});
