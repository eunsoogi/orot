import { runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDietRepository } from '../dietRepository';
import { mealIdsFor } from '../dietRegistration';
import { fakeNative, preparedPhoto } from '../testSupport/dietTestSupport';

/**
 * #3247: meal photos showed "사진을 찾을 수 없어요." and every other meal lost its
 * photos after one meal was deleted. These tests use the real migrated schema and the
 * stored shape of meals and photos (one row per photo id, files keyed by that id).
 */
const now = '2026-12-08T05:05:00.000Z';
const week = { from: '2026-12-07', to: '2026-12-13' };

async function setup() {
  const connection = openSqliteTestDatabase(':memory:');
  await runMigrations(connection.database);
  const fake = fakeNative();
  const repository = createDietRepository(
    async () => connection.database,
    fake.native,
  );
  return { ...fake, connection, repository, close: connection.close };
}

function draft(...photos: ReturnType<typeof preparedPhoto>[]) {
  return { key: photos[0]!.id, photos };
}

/** Three meals of one day saved from the registration review, as on the device. */
async function threeMeals(fixture: Awaited<ReturnType<typeof setup>>) {
  const lunch = draft(
    preparedPhoto('1', '2026-12-08T05:05:00.000Z'),
    preparedPhoto('2', '2026-12-08T05:06:00.000Z'),
  );
  const coffee = draft(preparedPhoto('3', '2026-12-08T05:57:00.000Z'));
  const dinner = draft(preparedPhoto('4', '2026-12-08T09:30:00.000Z'));
  const drafts = [lunch, coffee, dinner];
  fixture.store(...drafts.flatMap(item => item.photos.map(photo => photo.id)));
  const result = await fixture.repository.saveDrafts(
    drafts,
    mealIdsFor(drafts),
    now,
  );
  expect(result.status).toBe('saved');
  return { lunch, coffee, dinner, drafts };
}

const idsOf = (...drafts: ReturnType<typeof draft>[]) =>
  drafts.flatMap(item => item.photos.map(photo => photo.id));

test('a repeated save of the same review keeps the photos of the meals already saved', async () => {
  const fixture = await setup();
  try {
    const { drafts } = await threeMeals(fixture);
    // The review screen stayed open after saving (#3248) and 저장하기 was tapped again.
    await expect(
      fixture.repository.saveDrafts(drafts, mealIdsFor(drafts), now),
    ).resolves.toMatchObject({ status: 'already_registered' });
    const ids = idsOf(...drafts);
    expect(ids.filter(id => !fixture.files.has(id))).toEqual([]);
    const shown = await fixture.repository.photoFiles(ids);
    expect(Object.keys(shown).sort()).toEqual([...ids].sort());
  } finally {
    fixture.close();
  }
});

test('deleting one meal keeps every other meal photo and thumbnail', async () => {
  const fixture = await setup();
  try {
    const { lunch, coffee, dinner } = await threeMeals(fixture);
    const coffeeId = `meal-${coffee.key}`;
    await fixture.repository.deleteMeal(coffeeId, now);
    // The next launch reconciles against the remaining rows.
    await fixture.repository.recover('2026-12-08T10:00:00.000Z');
    const kept = idsOf(lunch, dinner);
    const shown = await fixture.repository.photoFiles(kept);
    for (const id of kept) {
      expect(shown[id]).toEqual({
        display: `file:///d/${id}`,
        thumbnail: `file:///t/${id}`,
      });
    }
    expect(idsOf(coffee).some(id => fixture.files.has(id))).toBe(false);
    const day = await fixture.repository.loadDay('2026-12-08', week);
    expect(day.meals.map(stored => stored.meal.id)).toEqual([
      `meal-${lunch.key}`,
      `meal-${dinner.key}`,
    ]);
  } finally {
    fixture.close();
  }
});

test('a late discard of saved or finally deleted photo ids never removes another meal’s files', async () => {
  const fixture = await setup();
  try {
    const { lunch, coffee } = await threeMeals(fixture);
    await fixture.repository.deleteMeal(`meal-${coffee.key}`, now);
    // For example the review screen's unmount cleanup with ids that were saved after all.
    await fixture.repository.discardPhotos(idsOf(lunch, coffee));
    expect(idsOf(lunch).every(id => fixture.files.has(id))).toBe(true);
    expect(await fixture.repository.readMeal(`meal-${coffee.key}`)).toBeNull();
    expect(idsOf(coffee).some(id => fixture.files.has(id))).toBe(false);
    const shown = await fixture.repository.photoFiles(idsOf(lunch));
    expect(Object.keys(shown)).toEqual(idsOf(lunch));
  } finally {
    fixture.close();
  }
});

test('a newly registered meal resolves its photo right after saving', async () => {
  const fixture = await setup();
  try {
    await threeMeals(fixture);
    const snack = draft(preparedPhoto('5', '2026-12-08T05:57:30.000Z'));
    fixture.store(...idsOf(snack));
    const result = await fixture.repository.saveDrafts(
      [snack],
      mealIdsFor([snack]),
      now,
    );
    expect(result).toEqual({ status: 'saved', mealIds: [`meal-${snack.key}`] });
    const stored = await fixture.repository.readMeal(`meal-${snack.key}`);
    const shown = await fixture.repository.photoFiles(
      stored!.photos.map(photo => photo.id),
    );
    expect(shown[snack.key]).toBeDefined();
  } finally {
    fixture.close();
  }
});

test('stored rows keep only photo ids, so file locations resolve at read time', async () => {
  const fixture = await setup();
  try {
    await threeMeals(fixture);
    const rows = await fixture.connection.database.execute(
      'SELECT payload_json FROM meal_photos',
    );
    expect(rows.rows.length).toBe(4);
    for (const row of rows.rows) {
      expect(String(row.payload_json)).not.toMatch(
        /file:|\/var\/|Containers|\.jpg/,
      );
    }
  } finally {
    fixture.close();
  }
});
