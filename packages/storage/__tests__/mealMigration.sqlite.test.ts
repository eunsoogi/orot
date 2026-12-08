import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emptyMealNutrients } from '@orot/domain';
import {
  createCustomFood,
  createRecordRepository,
  CustomFoodDuplicateError,
  CustomFoodLimitError,
  deleteCustomFood,
  insertMeal,
  listCustomFoods,
  listMealsForLocalDate,
  readCustomFood,
  readMeal,
  runMigrations,
  touchCustomFood,
  updateCustomFood,
} from '../src';
import { openSqliteTestDatabase } from './sqliteTestDatabase';
import { createdAt, food, hash, mealWith, photo } from './mealStorageSupport';

const customFood = (id: string, name: string, overrides: Record<string, unknown> = {}) => ({
  id,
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
  ...overrides,
});

describe('meal schema migration', () => {
  it('upgrades a version 21 database without changing its existing records', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'orot-meal-migration-'));
    const path = join(directory, 'database.sqlite');
    let fixture = openSqliteTestDatabase(path);
    try {
      await runMigrations(fixture.database);
      const encounter = {
        id: 'existing-encounter',
        effectiveAt: '2026-01-01T00:00:00Z',
        recordedAt: '2026-01-01T00:00:00Z',
        ingestedAt: '2026-01-01T00:00:00Z',
        provenance: { origin: 'user_reported' as const, sourceRecordIds: [] },
        reviewState: { status: 'unreviewed' as const },
        encounterKind: 'outpatient' as const,
        summary: 'Synthetic encounter.',
      };
      await createRecordRepository(fixture.database).put('encounter', encounter);
      // Recreate the version 21 shape: no meal tables yet.
      for (const table of ['meal_photos', 'meal_photo_exclusions', 'custom_foods', 'meal_entries'])
        await fixture.database.execute(`DROP TABLE ${table}`);
      await fixture.database.execute('PRAGMA user_version = 21');
      const before = await fixture.database.execute('SELECT * FROM encounters');
      fixture.close();

      fixture = openSqliteTestDatabase(path);
      await runMigrations(fixture.database);
      expect((await fixture.database.execute('PRAGMA user_version')).rows[0]!.user_version).toBe(
        22,
      );
      expect((await fixture.database.execute('SELECT * FROM encounters')).rows).toEqual(
        before.rows,
      );
      const tables = await fixture.database.execute(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('meal_entries', 'meal_photos', 'meal_photo_exclusions', 'custom_foods') ORDER BY name",
      );
      expect(tables.rows.map((row) => row.name)).toEqual([
        'custom_foods',
        'meal_entries',
        'meal_photo_exclusions',
        'meal_photos',
      ]);
    } finally {
      fixture.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('round-trips meals and custom foods through a copied database file, as a device restore does', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'orot-meal-backup-'));
    const original = join(directory, 'original.sqlite');
    const restored = join(directory, 'restored.sqlite');
    const source = openSqliteTestDatabase(original);
    let copy: ReturnType<typeof openSqliteTestDatabase> | undefined;
    try {
      await runMigrations(source.database);
      const photos = [photo('meal', 0, hash('a'), { assetLocalId: 'asset-1' })];
      const meal = { ...mealWith('meal', photos), partySize: 2, menuItems: [food()] };
      await insertMeal(source.database, meal, photos);
      await createCustomFood(source.database, customFood('food-1', '집밥 카레'));
      const expected = await readMeal(source.database, 'meal');
      source.close();
      copyFileSync(original, restored);

      copy = openSqliteTestDatabase(restored);
      await runMigrations(copy.database);
      expect(await readMeal(copy.database, 'meal')).toEqual(expected);
      expect(await readCustomFood(copy.database, 'food-1')).toEqual(
        customFood('food-1', '집밥 카레'),
      );
      // Restored duplicate keys still protect the same photo from a second registration.
      const again = [photo('again', 0, hash('a'))];
      await expect(insertMeal(copy.database, mealWith('again', again), again)).rejects.toThrow();
    } finally {
      copy?.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('clears meals and custom foods in the all-local-data wipe', async () => {
    const { database, close } = openSqliteTestDatabase(':memory:');
    try {
      await runMigrations(database);
      const photos = [photo('meal', 0, hash('a'))];
      await insertMeal(database, mealWith('meal', photos), photos);
      await createCustomFood(database, customFood('food-1', '카레'));
      await createRecordRepository(database).deleteAllLocalData();
      expect(await listMealsForLocalDate(database, '2026-12-07')).toEqual([]);
      expect(await listCustomFoods(database)).toEqual([]);
      expect((await database.execute('SELECT count(*) AS n FROM meal_photos')).rows[0]!.n).toBe(0);
    } finally {
      close();
    }
  });
});

describe('custom foods', () => {
  it('treats the same comparable name and serving as one food', async () => {
    const { database, close } = openSqliteTestDatabase(':memory:');
    try {
      await runMigrations(database);
      await createCustomFood(database, customFood('food-1', '돼지고기 김치찌개'));
      await expect(
        createCustomFood(database, customFood('food-2', '돼지고기김치찌개(국)')),
      ).rejects.toEqual(new CustomFoodDuplicateError('food-1'));
      await createCustomFood(
        database,
        customFood('food-3', '돼지고기김치찌개', { servingLabel: '1그릇' }),
      );
      await expect(
        updateCustomFood(database, customFood('food-3', '돼지고기 김치찌개')),
      ).rejects.toBeInstanceOf(CustomFoodDuplicateError);
    } finally {
      close();
    }
  });

  it('lists recently used foods first and deletes without touching meals', async () => {
    const { database, close } = openSqliteTestDatabase(':memory:');
    try {
      await runMigrations(database);
      await createCustomFood(database, customFood('food-1', '카레'));
      await createCustomFood(database, customFood('food-2', '샐러드'));
      await touchCustomFood(database, 'food-2', '2026-12-07T07:00:00.000Z');
      expect((await listCustomFoods(database)).map((item) => item.id)).toEqual([
        'food-2',
        'food-1',
      ]);
      const photos = [photo('meal', 0, hash('a'))];
      const item = food({ name: '샐러드', foodRef: { kind: 'custom_food', id: 'food-2' } });
      const meal = { ...mealWith('meal', photos), menuItems: [item] };
      await insertMeal(database, meal, photos);
      await deleteCustomFood(database, 'food-2');
      expect((await readMeal(database, 'meal'))!.meal.menuItems).toEqual([item]);
    } finally {
      close();
    }
  });

  it('refuses the 2,001st custom food without removing any', async () => {
    const { database, close } = openSqliteTestDatabase(':memory:');
    try {
      await runMigrations(database);
      for (let index = 0; index < 2000; index += 1)
        await database.execute(
          "INSERT INTO custom_foods (id, normalized_name, serving_key, updated_at, payload_json) VALUES (?, ?, '', ?, '{}')",
          [`seed-${index}`, `seed-${index}`, createdAt],
        );
      await expect(
        createCustomFood(database, customFood('food-x', '새 음식')),
      ).rejects.toBeInstanceOf(CustomFoodLimitError);
      expect((await database.execute('SELECT count(*) AS n FROM custom_foods')).rows[0]!.n).toBe(
        2000,
      );
    } finally {
      close();
    }
  });
});
