import { runMigrations, type SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDietRepository } from '../dietRepository';
import { mealIdsFor } from '../dietRegistration';
import { fakeNative, preparedPhoto } from '../testSupport/dietTestSupport';

const now = '2026-12-07T06:00:00.000Z';
const week = { from: '2026-12-07', to: '2026-12-13' };

async function setup() {
  const connection = openSqliteTestDatabase(':memory:');
  await runMigrations(connection.database);
  const fake = fakeNative();
  const read = jest.spyOn(connection.database, 'execute');
  const repository = createDietRepository(
    async () => connection.database,
    fake.native,
  );
  return {
    ...fake,
    repository,
    read,
    database: connection.database,
    close: connection.close,
  };
}

function draft(...photos: ReturnType<typeof preparedPhoto>[]) {
  return { key: photos[0]!.id, photos };
}

test('saves suggested meals and lists them by local day in time order', async () => {
  const { repository, store, read, close } = await setup();
  try {
    const lunch = draft(preparedPhoto('a', '2026-12-07T03:34:10.000Z'));
    const breakfast = draft(preparedPhoto('b', '2026-12-06T23:10:00.000Z'));
    store(...[lunch, breakfast].flatMap(d => d.photos.map(p => p.id)));
    const drafts = [lunch, breakfast];
    const result = await repository.saveDrafts(drafts, mealIdsFor(drafts), now);
    expect(result).toEqual({
      status: 'saved',
      mealIds: [`meal-${lunch.key}`, `meal-${breakfast.key}`],
    });
    read.mockClear();
    const day = await repository.loadDay('2026-12-07', week);
    expect(read).toHaveBeenCalledTimes(1);
    expect(day.meals.map(stored => stored.meal.slot)).toEqual([
      'breakfast',
      'lunch',
    ]);
    expect(day.hasAnyMeal).toBe(true);
    expect(day.datesWithMeals).toEqual(['2026-12-07']);
  } finally {
    close();
  }
});

test('reports the owning meal for a photo that is already registered and discards new files', async () => {
  const { repository, store, files, close } = await setup();
  try {
    const first = draft(preparedPhoto('c'));
    store(first.photos[0]!.id);
    await repository.saveDrafts([first], mealIdsFor([first]), now);
    const again = draft(preparedPhoto('c'));
    store(again.photos[0]!.id);
    await expect(
      repository.saveDrafts([again], mealIdsFor([again]), now),
    ).resolves.toEqual({
      status: 'already_registered',
      mealId: `meal-${first.key}`,
      savedMealIds: [],
    });
    expect(files.has(again.photos[0]!.id)).toBe(false);
    expect(files.has(first.photos[0]!.id)).toBe(true);

    const fresh = preparedPhoto('d');
    store(fresh.id);
    const duplicate = preparedPhoto('c');
    store(duplicate.id);
    await expect(
      repository.withoutRegistered([fresh, duplicate]),
    ).resolves.toEqual({
      photos: [fresh],
      registered: 1,
    });
    expect(files.has(duplicate.id)).toBe(false);
  } finally {
    close();
  }
});

test('keeps the unsaved files after another failure so the same drafts can be saved again', async () => {
  const { repository, store, files, close } = await setup();
  try {
    const first = draft(preparedPhoto('e', '2026-12-07T03:00:00.000Z'));
    const second = draft(preparedPhoto('f', '2026-12-07T10:00:00.000Z'));
    store(...[first, second].flatMap(d => d.photos.map(p => p.id)));
    // Reusing one meal id makes the second insert fail with an ordinary database error.
    const failure = repository.saveDrafts(
      [first, second],
      () => 'meal-same',
      now,
    );
    await expect(failure).rejects.toMatchObject({
      savedMealIds: ['meal-same'],
    });
    expect(files.has(first.photos[0]!.id)).toBe(true);
    expect(files.has(second.photos[0]!.id)).toBe(true);

    await expect(
      repository.saveDrafts([second], mealIdsFor([second]), now),
    ).resolves.toEqual({ status: 'saved', mealIds: [`meal-${second.key}`] });
    const day = await repository.loadDay('2026-12-07', week);
    expect(day.meals.map(stored => stored.photos.length)).toEqual([1, 1]);
  } finally {
    close();
  }
});

test('keeps the new files when the lost photo lookup fails, so a retry saves them with files', async () => {
  const connection = openSqliteTestDatabase(':memory:');
  await runMigrations(connection.database);
  const fake = fakeNative();
  // The lost photo lookup is the first query of a save; this fails it once.
  let failNextQuery = false;
  const database: SqlDatabase = {
    execute: async (query, params) => {
      if (failNextQuery) {
        failNextQuery = false;
        throw new Error('disk I/O error');
      }
      return connection.database.execute(query, params);
    },
    transaction: operation => connection.database.transaction(operation),
  };
  const repository = createDietRepository(async () => database, fake.native);
  try {
    const drafts = [draft(preparedPhoto('a')), draft(preparedPhoto('b'))];
    const ids = drafts.flatMap(d => d.photos.map(p => p.id));
    fake.store(...ids);
    failNextQuery = true;
    await expect(
      repository.saveDrafts(drafts, mealIdsFor(drafts), now),
    ).rejects.toMatchObject({ savedMealIds: [] });
    expect(ids.map(id => fake.files.has(id))).toEqual([true, true]);

    const retry = await repository.saveDrafts(drafts, mealIdsFor(drafts), now);
    expect(retry.status).toBe('saved');
    expect(Object.keys(await repository.photoFiles(ids)).sort()).toEqual(
      [...ids].sort(),
    );
  } finally {
    connection.close();
  }
});

test('removes a deleted meal and its photo rows and files before returning', async () => {
  const { repository, store, files, hidden, database, close } = await setup();
  try {
    const meal = draft(preparedPhoto('e'));
    const keep = draft(preparedPhoto('f'));
    const id = meal.photos[0]!.id;
    const keepId = keep.photos[0]!.id;
    store(id, keepId);
    await repository.saveDrafts([meal, keep], mealIdsFor([meal, keep]), now);
    const mealId = `meal-${meal.key}`;
    await repository.deleteMeal(mealId, '2026-12-07T06:01:00.000Z');
    expect(await repository.readMeal(mealId)).toBeNull();
    expect(
      (await database.execute('SELECT id FROM meal_entries ORDER BY id')).rows,
    ).toEqual([{ id: `meal-${keep.key}` }]);
    expect(
      (await database.execute('SELECT id FROM meal_photos ORDER BY id')).rows,
    ).toEqual([{ id: keepId }]);
    expect(files.has(id) || hidden.has(id)).toBe(false);
    expect(files.has(keepId)).toBe(true);
  } finally {
    close();
  }
});

test('launch recovery commits leftover deletions and removes files without rows', async () => {
  const { repository, store, files, database, close } = await setup();
  try {
    const kept = draft(preparedPhoto('f'));
    const deleted = draft(preparedPhoto('1'));
    const orphan = preparedPhoto('2');
    store(kept.photos[0]!.id, deleted.photos[0]!.id, orphan.id);
    const drafts = [kept, deleted];
    await repository.saveDrafts(drafts, mealIdsFor(drafts), now);
    await database.execute(
      'UPDATE meal_entries SET deleted_at = ? WHERE id = ?',
      ['2027-12-07T06:01:00.000Z', `meal-${deleted.key}`],
    );
    await repository.recover('2026-12-07T07:00:00.000Z');
    expect(await repository.readMeal(`meal-${deleted.key}`)).toBeNull();
    expect([...files]).toEqual([kept.photos[0]!.id]);
  } finally {
    close();
  }
});

test('adds and removes photos of a saved meal, discarding files that could not be added', async () => {
  const { repository, store, files, close } = await setup();
  try {
    const meal = draft(preparedPhoto('3'));
    store(meal.photos[0]!.id);
    await repository.saveDrafts([meal], mealIdsFor([meal]), now);
    const mealId = `meal-${meal.key}`;
    const extra = preparedPhoto('4');
    store(extra.id);
    await repository.addPhotos(mealId, [extra]);
    expect((await repository.readMeal(mealId))?.photos).toHaveLength(2);
    const duplicate = preparedPhoto('3');
    store(duplicate.id);
    await expect(repository.addPhotos(mealId, [duplicate])).rejects.toThrow();
    expect(files.has(duplicate.id)).toBe(false);
    await repository.removePhoto(mealId, extra.id);
    expect((await repository.readMeal(mealId))?.photos).toHaveLength(1);
    expect(files.has(extra.id)).toBe(false);
  } finally {
    close();
  }
});
test.each([
  ['meal_entries', 'id', 'different-meal'],
  ['meal_photos', 'id', '00000000-0000-4000-9000-999999999999'],
  ['meal_photos', 'mealId', 'different-parent'],
  ['meal_photos', 'order', 1],
])(
  'does not publish a mismatched %s payload %s',
  async (table, field, value) => {
    const { repository, store, database, close } = await setup();
    try {
      const first = draft(preparedPhoto('e'));
      store(first.photos[0]!.id);
      const rows = [first];
      const save = await repository.saveDrafts(rows, mealIdsFor(rows), now);
      expect(save.status).toBe('saved');
      await database.execute(
        `UPDATE ${table} SET payload_json = json_set(payload_json, ?, ?)`,
        ['$.'.concat(field), value],
      );
      const day = repository.loadDay('2026-12-07', week);
      await expect(day).rejects.toThrow('identity is inconsistent.');
    } finally {
      close();
    }
  },
);
