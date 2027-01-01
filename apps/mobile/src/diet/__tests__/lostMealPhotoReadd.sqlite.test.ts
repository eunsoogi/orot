import { MealPhotoAlreadyRegisteredError, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDietRepository } from '../dietRepository';
import { mealIdsFor } from '../dietRegistration';
import { fakeNative, preparedPhoto } from '../testSupport/dietTestSupport';

/**
 * #3253: after the #3247 bug, a meal row and its photo row remain but the photo files are
 * gone. The rows here are written through the real save path and migrations; only the file
 * store loses the files, as on the affected devices. Synthetic ids and hashes only.
 */
const now = '2026-12-07T06:00:00.000Z';
const week = { from: '2026-12-07', to: '2026-12-13' };

async function setup() {
  const connection = openSqliteTestDatabase(':memory:');
  await runMigrations(connection.database);
  const fake = fakeNative();
  const repository = createDietRepository(
    async () => connection.database,
    fake.native,
  );
  const rows = async (sql: string, parameters: (string | number)[] = []) =>
    (await connection.database.execute(sql, parameters)).rows;
  return { ...fake, repository, rows, close: connection.close };
}

type Setup = Awaited<ReturnType<typeof setup>>;

/** Saves one meal with one photo, then loses its files the way #3247 did. */
async function mealWithPhoto(context: Setup, digit: string, lose: boolean) {
  const original = preparedPhoto(digit);
  context.store(original.id);
  const drafts = [{ key: original.id, photos: [original] }];
  const saved = await context.repository.saveDrafts(
    drafts,
    mealIdsFor(drafts),
    now,
  );
  if (saved.status !== 'saved') throw new Error('setup save failed');
  if (lose) context.files.delete(original.id);
  return { mealId: saved.mealIds[0]!, original };
}

/** What the list thumbnail and the detail would show for a meal. */
async function shown(context: Setup, mealId: string) {
  const stored = await context.repository.readMeal(mealId);
  const ids = stored?.photos.map(photo => photo.id) ?? [];
  const files = await context.repository.photoFiles(ids);
  return { stored, ids, files };
}

async function counts(context: Setup, digit: string) {
  const [meals] = await context.rows('SELECT count(*) AS n FROM meal_entries');
  const [photos] = await context.rows(
    'SELECT count(*) AS n FROM meal_photos WHERE content_hash = ?',
    [`sha256:${digit.repeat(64)}`],
  );
  return { meals: Number(meals!.n), photos: Number(photos!.n) };
}

test('re-adding the same image to a meal whose photo file is missing restores it', async () => {
  const context = await setup();
  try {
    const { mealId, original } = await mealWithPhoto(context, 'e', true);
    const [mealBefore] = await context.rows(
      'SELECT payload_json FROM meal_entries WHERE id = ?',
      [mealId],
    );
    expect((await shown(context, mealId)).files).toEqual({});

    const again = preparedPhoto('e', '2026-12-08T09:00:00.000Z');
    context.store(again.id);
    await context.repository.addPhotos(mealId, [again]);

    const { stored, ids, files } = await shown(context, mealId);
    expect(ids).toEqual([again.id]);
    expect(files[again.id]).toEqual({
      display: `file:///d/${again.id}`,
      thumbnail: `file:///t/${again.id}`,
    });
    // The meal and the record's own fields stay; only the files behind it are new.
    expect(stored!.photos[0]).toEqual({
      ...original,
      id: again.id,
      mealId,
      order: 0,
    });
    const [mealAfter] = await context.rows(
      'SELECT payload_json FROM meal_entries WHERE id = ?',
      [mealId],
    );
    expect(mealAfter).toEqual(mealBefore);
    expect(await counts(context, 'e')).toEqual({ meals: 1, photos: 1 });
    expect(context.files.has(again.id)).toBe(true);

    // The day list shows its thumbnail.
    const day = await context.repository.loadDay('2026-12-07', week);
    const listed = day.meals.flatMap(meal =>
      meal.photos.map(photo => photo.id),
    );
    expect(Object.keys(await context.repository.photoFiles(listed))).toEqual([
      again.id,
    ]);
    // The next launch's reconciliation keeps the new files.
    await context.repository.recover('2026-12-08T10:00:00.000Z');
    expect(context.files.has(again.id)).toBe(true);
  } finally {
    context.close();
  }
});

test('re-adding from the home screen puts the photo back into its meal without a new meal', async () => {
  const context = await setup();
  try {
    const { mealId } = await mealWithPhoto(context, 'f', true);
    const again = preparedPhoto('f');
    context.store(again.id);
    const drafts = [{ key: again.id, photos: [again] }];
    await expect(
      context.repository.saveDrafts(drafts, mealIdsFor(drafts), now),
    ).resolves.toEqual({
      status: 'already_registered',
      mealId,
      savedMealIds: [],
    });
    expect((await shown(context, mealId)).ids).toEqual([again.id]);
    expect(context.files.has(again.id)).toBe(true);
    expect(await counts(context, 'f')).toEqual({ meals: 1, photos: 1 });

    // Several photos at once: the lost one goes back, the new one stays for review.
    const { mealId: other } = await mealWithPhoto(context, 'a', true);
    const fresh = preparedPhoto('b');
    const lostAgain = preparedPhoto('a');
    context.store(fresh.id, lostAgain.id);
    await expect(
      context.repository.withoutRegistered([fresh, lostAgain]),
    ).resolves.toEqual({ photos: [fresh], registered: 1 });
    expect((await shown(context, other)).ids).toEqual([lostAgain.id]);
    expect(context.files.has(lostAgain.id)).toBe(true);
  } finally {
    context.close();
  }
});

test('a photo whose file still exists is still rejected as a duplicate', async () => {
  const context = await setup();
  try {
    const { mealId, original } = await mealWithPhoto(context, 'c', false);
    const { mealId: target } = await mealWithPhoto(context, 'd', false);

    const intoOther = preparedPhoto('c');
    context.store(intoOther.id);
    await expect(
      context.repository.addPhotos(target, [intoOther]),
    ).rejects.toBeInstanceOf(MealPhotoAlreadyRegisteredError);
    expect(context.files.has(intoOther.id)).toBe(false);

    const asNewMeal = preparedPhoto('c');
    context.store(asNewMeal.id);
    const drafts = [{ key: asNewMeal.id, photos: [asNewMeal] }];
    await expect(
      context.repository.saveDrafts(drafts, mealIdsFor(drafts), now),
    ).resolves.toEqual({
      status: 'already_registered',
      mealId,
      savedMealIds: [],
    });
    expect(context.files.has(asNewMeal.id)).toBe(false);

    const inList = preparedPhoto('c');
    context.store(inList.id);
    await expect(
      context.repository.withoutRegistered([inList]),
    ).resolves.toEqual({ photos: [], registered: 1 });

    expect((await shown(context, mealId)).ids).toEqual([original.id]);
    expect(context.files.has(original.id)).toBe(true);
    expect(await counts(context, 'c')).toEqual({ meals: 2, photos: 1 });
  } finally {
    context.close();
  }
});

test('final deletion releases its photo duplicate key, while an unreadable store keeps existing checks', async () => {
  const context = await setup();
  try {
    const { mealId, original } = await mealWithPhoto(context, '1', false);
    await context.repository.deleteMeal(mealId, now);
    const again = preparedPhoto('1');
    context.store(again.id);
    const drafts = [{ key: again.id, photos: [again] }];
    await expect(
      context.repository.saveDrafts(drafts, mealIdsFor(drafts), now),
    ).resolves.toEqual({ status: 'saved', mealIds: [`meal-${again.id}`] });
    expect((await shown(context, mealId)).stored).toBeNull();
    expect((await shown(context, `meal-${again.id}`)).ids).toEqual([again.id]);
    expect(context.files.has(original.id)).toBe(false);

    const { mealId: lost } = await mealWithPhoto(context, '2', true);
    const unreadable = preparedPhoto('2');
    context.store(unreadable.id);
    jest
      .mocked(context.native.photoFiles)
      .mockRejectedValueOnce(new Error('store unavailable'));
    await expect(
      context.repository.addPhotos(lost, [unreadable]),
    ).rejects.toBeInstanceOf(MealPhotoAlreadyRegisteredError);
    expect(await counts(context, '2')).toEqual({ meals: 2, photos: 1 });
  } finally {
    context.close();
  }
});
