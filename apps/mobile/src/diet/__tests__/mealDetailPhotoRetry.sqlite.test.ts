import { runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDietRepository } from '../dietRepository';
import { mealIdsFor } from '../dietRegistration';
import { addPhotosWithRetry } from '../mealDetailPhotoSave';
import { fakeNative, preparedPhoto } from '../testSupport/dietTestSupport';

/**
 * #3288: "사진 추가" in the meal detail must not lose new photos when the save fails. The
 * rows go through the real repository and migrations on in-memory SQLite; only the database
 * write fails, the way a full or locked device fails it. Synthetic ids and hashes only.
 */
const now = '2026-12-07T06:00:00.000Z';

async function setup() {
  const connection = openSqliteTestDatabase(':memory:');
  await runMigrations(connection.database);
  const fake = fakeNative();
  const repository = createDietRepository(
    async () => connection.database,
    fake.native,
  );
  const transaction = connection.database.transaction.bind(connection.database);
  /** Fails the `nth` transaction from now on (1-based), once. */
  const failWrite = (nth = 1) => {
    let calls = 0;
    return jest
      .spyOn(connection.database, 'transaction')
      .mockImplementation(async work => {
        calls += 1;
        if (calls === nth) throw new Error('database or disk is full');
        return transaction(work);
      });
  };
  return { ...fake, repository, failWrite, close: connection.close };
}

type Setup = Awaited<ReturnType<typeof setup>>;
let context: Setup;

beforeEach(async () => {
  context = await setup();
});

afterEach(() => context.close());

async function savedMeal(digit: string) {
  const original = preparedPhoto(digit);
  context.store(original.id);
  const drafts = [{ key: original.id, photos: [original] }];
  const saved = await context.repository.saveDrafts(
    drafts,
    mealIdsFor(drafts),
    now,
  );
  if (saved.status !== 'saved') throw new Error('setup save failed');
  return { mealId: saved.mealIds[0]!, original };
}

function newPhoto(digit: string) {
  const photo = preparedPhoto(digit);
  context.store(photo.id);
  return photo;
}

const photoIds = async (mealId: string) =>
  (await context.repository.readMeal(mealId))?.photos.map(photo => photo.id);

test('a failed camera save keeps the photo and a retry attaches it to the same meal', async () => {
  const { mealId, original } = await savedMeal('1');
  const shot = newPhoto('2');
  context.failWrite();
  const ask = jest.fn(async () => {
    // The file is still on disk while the person decides.
    expect(context.files.has(shot.id)).toBe(true);
    return true;
  });
  await addPhotosWithRetry(context.repository, mealId, [shot], 'camera', ask);
  expect(ask).toHaveBeenCalledTimes(1);
  expect(ask).toHaveBeenCalledWith('저장하지 못했어요.', 'camera');
  expect(await photoIds(mealId)).toEqual([original.id, shot.id]);
  await context.repository.recover(now);
  expect([...context.files].sort()).toEqual([original.id, shot.id].sort());
});

test('a repeated failure asks again before the retry succeeds', async () => {
  const { mealId } = await savedMeal('3');
  const picked = newPhoto('4');
  context.failWrite();
  const ask = jest
    .fn(async () => true)
    .mockImplementationOnce(async () => {
      context.failWrite();
      return true;
    });
  await addPhotosWithRetry(context.repository, mealId, [picked], 'album', ask);
  expect(ask).toHaveBeenCalledTimes(2);
  expect(ask).toHaveBeenLastCalledWith('저장하지 못했어요.', 'album');
  expect(await photoIds(mealId)).toHaveLength(2);
});

test('cancelling after a failure discards the new photos and keeps the meal as it was', async () => {
  const { mealId, original } = await savedMeal('5');
  const shot = newPhoto('6');
  context.failWrite();
  const ask = jest.fn(async () => false);
  await expect(
    addPhotosWithRetry(context.repository, mealId, [shot], 'camera', ask),
  ).rejects.toThrow('database or disk is full');
  expect(context.files.has(shot.id)).toBe(false);
  expect(await photoIds(mealId)).toEqual([original.id]);
  await context.repository.recover(now);
  expect([...context.files]).toEqual([original.id]);
});

test('a copy relinked to a lost photo survives the failure, the cancel and a retry', async () => {
  const { mealId, original } = await savedMeal('7');
  context.files.delete(original.id); // The #3247 loss: the row stays, the files are gone.
  const again = newPhoto('7');
  const extra = newPhoto('8');
  // The relink commits in the first transaction; adding the new photo fails in the second.
  context.failWrite(2);
  const cancel = jest.fn(async () => false);
  await expect(
    addPhotosWithRetry(
      context.repository,
      mealId,
      [again, extra],
      'camera',
      cancel,
    ),
  ).rejects.toThrow();
  expect(await photoIds(mealId)).toEqual([again.id]);
  expect(context.files.has(again.id)).toBe(true);
  expect(context.files.has(extra.id)).toBe(false);
  await context.repository.recover(now);
  expect([...context.files]).toEqual([again.id]);

  // Retrying the same selection attaches only the photo the relink did not cover.
  const retried = newPhoto('9');
  context.failWrite();
  const retry = jest.fn(async () => true);
  await addPhotosWithRetry(
    context.repository,
    mealId,
    [again, retried],
    'album',
    retry,
  );
  expect(retry).toHaveBeenCalledTimes(1);
  expect(await photoIds(mealId)).toEqual([again.id, retried.id]);
});

test('a failure a retry cannot fix gives up without asking', async () => {
  const { mealId } = await savedMeal('a');
  const shots = ['b', 'c', 'd', 'e', 'f'].map(newPhoto);
  // The meal is gone, so saving the same photos again cannot work.
  await context.repository.deleteMeal(mealId, now);
  const ask = jest.fn(async () => true);
  await expect(
    addPhotosWithRetry(context.repository, mealId, shots, 'camera', ask),
  ).rejects.toThrow();
  expect(ask).not.toHaveBeenCalled();
  for (const shot of shots) expect(context.files.has(shot.id)).toBe(false);
  await context.repository.undoDelete(mealId);
  expect(await photoIds(mealId)).toHaveLength(1);
});
