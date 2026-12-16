import {
  commitMealDeletion,
  countMealsInPeriod,
  createMealTables,
  insertMeal,
  markMealDeleted,
  readMealPeriod,
  readMealCitationFact,
  updateMeal,
  setMealMenuRecognition,
  undoMealDeletion,
} from '../src';
import { createdAt, food, hash, mealWith, photo } from './mealStorageSupport';
import { openSqliteTestDatabase } from './sqliteTestDatabase';

const period = {
  fromInclusive: '2026-12-07T00:00:00+09:00',
  toExclusive: '2026-12-08T00:00:00+09:00',
};

test('meal facts are projected once per meal in instant order, within the half-open range', async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await createMealTables(database);
    for (const [id, capturedAt] of [
      ['a', '2026-12-06T14:59:59.999Z'],
      ['d', '2026-12-07T15:00:00.000Z'],
      ['c', '2026-12-07T14:59:59.999Z'],
      ['b', '2026-12-06T15:00:00.000Z'],
    ] as const) {
      const photos = [photo(id, 0, hash(id), { capturedAt, utcOffsetMinutes: -420 })];
      if (id === 'b') photos.push(photo(id, 1, hash('e'), { capturedAt }));
      await insertMeal(
        database,
        {
          ...mealWith(id, photos),
          slot: 'snack',
          menuItems: id === 'b' ? [food({ name: '밥', nameSource: 'ai' }), food()] : [],
          partySize: 3,
        },
        photos,
      );
    }
    const failure = { status: 'failed', reason: 'offline', finishedAt: createdAt } as const;
    await setMealMenuRecognition(database, 'c', failure);
    const read = jest.spyOn(database, 'execute');
    expect(await countMealsInPeriod(database, period)).toBe(2);
    expect(read.mock.calls[0]![0]).not.toMatch(/payload_json|menu_recognition|meal_photos/i);
    const first = await readMealPeriod(database, { ...period, limit: 1 });
    expect(first).toEqual({
      records: [
        {
          id: 'b',
          occurredAt: '2026-12-06T15:00:00.000Z',
          utcOffsetMinutes: -420,
          slot: 'snack',
          menuNames: ['밥', '김치찌개'],
          recognition: null,
        },
      ],
      omittedCount: 1,
    });
    expect(read.mock.calls[1]![0]).not.toMatch(/meal_photos|nutrient|partySize|serving/i);
    const all = await readMealPeriod(database, period);
    expect(all.omittedCount).toBe(0);
    expect(all.records[1]).toMatchObject({ id: 'c', recognition: failure, menuNames: [] });
    expect(JSON.stringify(all)).not.toMatch(/sha256|assetLocalId|energyKcal|partySize|1인분/);
  } finally {
    close();
  }
});

test('pending and final deletion exclude a meal before counting, limiting or decoding it', async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await createMealTables(database);
    const pictures = [photo('removed', 0, hash('a'))];
    await insertMeal(database, mealWith('removed', pictures), pictures);
    await markMealDeleted(database, 'removed', createdAt);
    expect(await countMealsInPeriod(database, period)).toBe(0);
    expect(await readMealPeriod(database, period)).toEqual({ records: [], omittedCount: 0 });
    await undoMealDeletion(database, 'removed');
    expect(await countMealsInPeriod(database, period)).toBe(1);
    await markMealDeleted(database, 'removed', createdAt);
    await commitMealDeletion(database, 'removed');
    expect(await countMealsInPeriod(database, period)).toBe(0);
    await expect(readMealPeriod(database, { ...period, limit: 0 })).rejects.toThrow();
    await expect(
      countMealsInPeriod(database, { ...period, toExclusive: period.fromInclusive }),
    ).rejects.toThrow();
  } finally {
    close();
  }
});

test('a saved meal locator selects the same edited row outside its old period, then respects deletion', async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await createMealTables(database);
    const photos = [photo('exact', 0, hash('c'))];
    const meal = { ...mealWith('exact', photos), menuItems: [food({ name: 'original-meal' })] };
    await insertMeal(database, meal, photos);
    await insertMeal(
      database,
      { ...meal, id: 'neighbor', menuItems: [food({ name: 'wrong-meal' })] },
      [photo('neighbor', 0, hash('d'))],
    );
    await updateMeal(database, {
      ...meal,
      occurredAt: '2035-03-10T11:00:00.000Z',
      menuItems: [food({ name: 'edited-meal' })],
    });
    const execute = jest.spyOn(database, 'execute');
    expect(await readMealCitationFact(database, 'exact')).toMatchObject({
      id: 'exact',
      occurredAt: '2035-03-10T11:00:00.000Z',
      menuNames: ['edited-meal'],
    });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]![0]).not.toMatch(/meal_photos|nutrient|partySize|serving/i);
    expect(execute.mock.calls[0]![1]).toEqual(['exact']);
    await markMealDeleted(database, 'exact', createdAt);
    expect(await readMealCitationFact(database, 'exact')).toBeNull();
    expect(await readMealCitationFact(database, 'neighbor')).toMatchObject({
      menuNames: ['wrong-meal'],
    });
  } finally {
    close();
  }
});
