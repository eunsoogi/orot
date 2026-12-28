import { runMigrations, type SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDietRepository } from '../dietRepository';
import { mealExportChoice } from '../mealPhotoExport';
import { fakeNative, preparedPhoto } from '../testSupport/dietTestSupport';

const date = '2026-12-07';
const range = { from: date, to: date };
const now = '2026-12-07T12:00:00.000Z';
let db: ReturnType<typeof openSqliteTestDatabase>;
beforeEach(async () => {
  db = openSqliteTestDatabase(':memory:');
  await runMigrations(db.database);
});
afterEach(() => db.close());

async function seed(
  repository: ReturnType<typeof createDietRepository>,
  native: ReturnType<typeof fakeNative>,
) {
  const photos = ['a', 'b', 'c', 'd'].map((digit, index) =>
    preparedPhoto(digit, `2026-12-07T0${index + 1}:00:00.000Z`),
  );
  native.store(...photos.map(photo => photo.id));
  const meals = [photos.slice(0, 2), [photos[2]!], [photos[3]!]];
  let index = 0;
  await repository.saveDrafts(
    meals.map(group => ({ key: group[0]!.id, photos: group })),
    () => ['first', 'second', 'kept'][index++]!,
    now,
  );
  return { meals: (await repository.loadDay(date, range)).meals, photos };
}

it('removes exactly selected meals including unavailable export photos, only after SQLite commit', async () => {
  let checkedAcknowledgedRows = false;
  const native = fakeNative({
    discardPhotos: jest.fn(async () => {
      const remaining = await db.database.execute(
        'SELECT id FROM meal_entries ORDER BY id',
      );
      expect(remaining.rows).toEqual([{ id: 'kept' }]);
      checkedAcknowledgedRows = true;
    }),
  });
  const repo = createDietRepository(async () => db.database, native.native);
  const { meals, photos } = await seed(repo, native);
  native.files.delete(photos[1]!.id);
  const readable = await repo.photoFiles(photos.map(photo => photo.id));
  const selected = meals
    .slice(0, 2)
    .map(meal => mealExportChoice(meal, readable));
  expect(selected[0]?.photoIds).toEqual([photos[0]!.id]);
  await expect(
    repo.deleteSelectedMeals(selected, now, () => true),
  ).resolves.toBe(true);
  expect(checkedAcknowledgedRows).toBe(true);
  expect(native.native.discardPhotos).toHaveBeenCalledWith(
    photos.slice(0, 3).map(photo => photo.id),
  );
  expect(native.native.stagePhotoDeletion).not.toHaveBeenCalled();
  expect(await repo.readMeal('kept')).not.toBeNull();
});

it('deletes a meal of 100 photos together with more than 20 other meals', async () => {
  const native = fakeNative();
  const repo = createDietRepository(async () => db.database, native.native);
  const photos = Array.from({ length: 125 }, (_, index) => ({
    ...preparedPhoto('0', '2026-12-07T01:00:00.000Z'),
    contentHash: `sha256:${String(index).padStart(64, '0')}`,
  }));
  native.store(...photos.map(photo => photo.id));
  const groups = [
    photos.slice(0, 100),
    ...photos.slice(100).map(photo => [photo]),
  ];
  let index = 0;
  await repo.saveDrafts(
    groups.map(group => ({ key: group[0]!.id, photos: group })),
    () => `meal-${index++}`,
    now,
  );
  const { meals } = await repo.loadDay(date, range);
  expect(meals).toHaveLength(26);
  const choices = meals.map(meal => mealExportChoice(meal, null));
  await expect(
    repo.deleteSelectedMeals(choices, now, () => true),
  ).resolves.toBe(true);
  expect((await repo.loadDay(date, range)).meals).toEqual([]);
  expect(native.files.size).toBe(0);
});

it('rolls back all selected meals when one native SQLite delete is refused', async () => {
  const native = fakeNative();
  const repo = createDietRepository(async () => db.database, native.native);
  const { meals, photos } = await seed(repo, native);
  await db.database.execute(
    "CREATE TRIGGER deny_selected_second BEFORE DELETE ON meal_entries WHEN OLD.id = 'second' BEGIN SELECT RAISE(ABORT, 'synthetic veto'); END",
  );
  const choices = meals.slice(0, 2).map(meal => mealExportChoice(meal, null));
  await expect(
    repo.deleteSelectedMeals(choices, now, () => true),
  ).rejects.toThrow();
  expect((await repo.loadDay(date, range)).meals).toHaveLength(3);
  expect(native.files.size).toBe(photos.length);
  expect(native.native.discardPhotos).not.toHaveBeenCalled();
});

it.each(['row-change', 'db-owner', 'lock', 'selection'] as const)(
  'refuses the entire set at a stale %s boundary, retaining existing undo and app files',
  async cause => {
    const native = fakeNative();
    let current = true;
    let release = () => {};
    let checks = 0;
    const repo = createDietRepository(async () => db.database, native.native, {
      current: () => current || cause !== 'db-owner',
      protection: () => ({
        isForeground: () => true,
        confirmAvailable: async () => {
          if (++checks === 2) {
            if (cause === 'lock') release();
            if (cause === 'selection' || cause === 'db-owner') current = false;
          }
          return true;
        },
        subscribeToLoss: onLoss => {
          release = onLoss;
          return () => {};
        },
      }),
    });
    const { meals } = await seed(repo, native);
    await repo.deleteMeal('kept', now);
    if (cause === 'row-change')
      await repo.updateMeal({
        ...meals[1]!.meal,
        occurredAt: '2026-12-07T09:00:00.000Z',
      });
    const choices = meals.slice(0, 2).map(meal => mealExportChoice(meal, null));
    await expect(
      repo.deleteSelectedMeals(
        choices,
        now,
        () => current || cause !== 'selection',
      ),
    ).resolves.toBe(false);
    expect((await repo.loadDay(date, range)).meals).toHaveLength(2);
    expect(native.native.discardPhotos).not.toHaveBeenCalled();
    expect(native.hidden.size).toBe(1);
    if (cause === 'db-owner') {
      await expect(repo.undoDelete('kept')).rejects.toThrow(
        'Undo database owner changed',
      );
      const kept = await db.database.execute(
        'SELECT deleted_at FROM meal_entries WHERE id = ?',
        ['kept'],
      );
      expect(kept.rows).toEqual([{ deleted_at: now }]);
      expect(native.native.restorePhotoDeletion).not.toHaveBeenCalled();
      expect(native.hidden.size).toBe(1);
    } else {
      await repo.undoDelete('kept');
      expect(await repo.readMeal('kept')).not.toBeNull();
    }
  },
);

it('does not clean files when the bridge cannot acknowledge SQLite settlement', async () => {
  const native = fakeNative();
  let denyAcknowledgment = false;
  const owner: SqlDatabase = {
    execute: db.database.execute,
    async transaction(work) {
      await db.database.transaction(work);
      if (denyAcknowledgment) throw new Error('synthetic missing receipt');
    },
  };
  const repo = createDietRepository(async () => owner, native.native);
  const { meals } = await seed(repo, native);
  denyAcknowledgment = true;
  await expect(
    repo.deleteSelectedMeals(
      meals.slice(0, 2).map(meal => mealExportChoice(meal, null)),
      now,
      () => true,
    ),
  ).rejects.toThrow('synthetic missing receipt');
  expect(native.native.discardPhotos).not.toHaveBeenCalled();
});

it('never adopts another repository snapshot but deletes exact records whose export copies disappear', async () => {
  const native = fakeNative();
  const owner = createDietRepository(async () => db.database, native.native);
  const { meals, photos } = await seed(owner, native);
  const other = createDietRepository(async () => db.database, native.native);
  const choices = meals.slice(0, 2).map(meal => mealExportChoice(meal, null));
  await expect(
    other.deleteSelectedMeals(choices, now, () => true),
  ).resolves.toBe(false);
  native.files.delete(photos[2]!.id);
  await expect(
    owner.deleteSelectedMeals(choices, now, () => true),
  ).resolves.toBe(true);
  expect(
    (await owner.loadDay(date, range)).meals.map(item => item.meal.id),
  ).toEqual(['kept']);
  expect(native.native.photoFiles).not.toHaveBeenCalled();
  expect(native.native.discardPhotos).toHaveBeenCalledWith(
    photos.slice(0, 3).map(photo => photo.id),
  );
});
