import {
  commitMealDeletion,
  countMealsInPeriod,
  createMealTables,
  insertMeal,
  markMealDeleted,
  readMealCitationFacts,
  readMealPeriod,
  setMealMenuRecognition,
  undoMealDeletion,
  updateMeal,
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
    const local = await readMealPeriod(database, period, true);
    expect(local.records[0]?.nutrition?.energyKcal).toMatchObject({
      value: 600,
      counted: 2,
      foods: 2,
    });
    expect(local.records[1]?.nutrition).toBeUndefined();
    expect(JSON.stringify(local)).not.toMatch(/sha256|assetLocalId|partySize|1인분/);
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

test('an exact saved Visit meal keeps its time and slot after removing the last item or undoing removal', async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await createMealTables(database);
    const pictures = [photo('saved-meal', 0, hash('c'))];
    const opened = { ...mealWith('saved-meal', pictures), menuItems: [food()] };
    const moved = { ...opened, occurredAt: '2035-03-10T11:00:00.000Z', menuItems: [] };
    await insertMeal(database, opened, pictures);
    await updateMeal(database, moved);
    const decoyPhotos = [photo('same-time-decoy', 0, hash('d'))];
    const decoy = { ...mealWith('same-time-decoy', decoyPhotos), occurredAt: moved.occurredAt };
    await insertMeal(
      database,
      { ...decoy, menuItems: [food({ name: '다른 합성 식사' })] },
      decoyPhotos,
    );
    const retained = {
      id: moved.id,
      occurredAt: moved.occurredAt,
      slot: moved.slot,
      utcOffsetMinutes: moved.utcOffsetMinutes,
      menuNames: [],
    };
    const removed = await readMealCitationFacts(database, moved.id);
    await markMealDeleted(database, moved.id, createdAt);
    expect(await readMealCitationFacts(database, moved.id)).toBeUndefined();
    await undoMealDeletion(database, moved.id);
    const undone = await readMealCitationFacts(database, moved.id);
    await markMealDeleted(database, moved.id, createdAt);
    await commitMealDeletion(database, moved.id);
    expect(await readMealCitationFacts(database, moved.id)).toBeUndefined();
    expect(await readMealCitationFacts(database, decoy.id)).toMatchObject({
      id: decoy.id,
      menuNames: ['다른 합성 식사'],
    });
    expect({ removed, undone }).toEqual({ removed: retained, undone: retained });
  } finally {
    close();
  }
});
