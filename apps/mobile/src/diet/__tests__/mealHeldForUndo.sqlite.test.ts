import { conversationChangeUndoMs } from '../../storage/conversationChangeExpiry';
import { undoConversationChange } from '../../storage/conversationChangeLines';
import {
  conversationChangeFixture,
  forget,
} from '../../storage/testSupport/conversationChangeFixture';
import { markMealDeleted, readMeal } from '@orot/storage';
import { cleanUpConversationMealPhotos } from '../../storage/conversationMealPhotoCleanup';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import { isCurrentLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { mealPhotoNative } from '../mealPhotoNative';
import {
  addMeal,
  localTime,
} from '../../storage/testSupport/conversationRecords';
import { createDietRepository } from '../dietRepository';
import { mealIdsFor } from '../dietRegistration';
import { fakeNative, preparedPhoto } from '../testSupport/dietTestSupport';

jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));
jest.mock('../../storage/nativeProtectedData', () => ({
  ...jest.requireActual('../../storage/nativeProtectedData'),
  createNativeProtectedDataWitness: jest.fn(),
}));
jest.mock('../../storage/secureDatabase', () =>
  require('../../../test-support/secureDatabaseMock').secureDatabaseMock(
    'isCurrentLocalAgentMemoryDatabase',
  ),
);

const phoneFor = (
  database: Awaited<ReturnType<typeof conversationChangeFixture>>['database'],
) => {
  const phone = fakeNative();
  jest.mocked(mealPhotoNative).mockReturnValue(phone.native);
  jest
    .mocked(isCurrentLocalAgentMemoryDatabase)
    .mockImplementation(owner => owner === database);
  jest.mocked(createNativeProtectedDataWitness).mockReturnValue({
    confirmAvailable: async () => true,
    isForeground: () => true,
    readAvailability: async () => true,
    subscribeToLoss: () => () => {},
  });
  return phone;
};

const week = { from: '2026-12-07', to: '2026-12-13' };

test.each([
  ['its time is over', 'answer'],
  ['the conversation is deleted', 'delete'],
])('a removed meal and its photo disappear when %s', async (_, how) => {
  const f = await conversationChangeFixture();
  const phone = phoneFor(f.database);
  try {
    const removed = await addMeal(
      f.database,
      ['김치찌개'],
      localTime(-1, 12).at,
    );
    const kept = await addMeal(
      f.database,
      ['비빔밥'],
      localTime(-1, 18).at,
      'b',
    );
    // Older data may still have other marked meals.
    const byHand = await addMeal(
      f.database,
      ['국수'],
      localTime(-1, 8).at,
      'c',
    );
    const storedPhoto = async (id: string) =>
      (await readMeal(f.database, id))!.photos[0]!.id;
    const removedPhoto = await storedPhoto(removed);
    const keptPhoto = await storedPhoto(kept);
    const markedPhoto = await storedPhoto(byHand);
    await markMealDeleted(f.database, byHand, new Date().toISOString());
    for (const id of [removedPhoto, keptPhoto, markedPhoto]) phone.store(id);
    // A stale cleanup entry must not remove a photo that another meal owns.
    await f.database.execute(
      'INSERT INTO conversation_meal_photo_cleanup (photo_id) VALUES (?)',
      [keptPhoto],
    );
    const stored = async () =>
      (
        await f.database.execute(
          'SELECT id, (SELECT count(*) FROM meal_photos p WHERE p.meal_id = m.id) AS photos FROM meal_entries m ORDER BY id',
        )
      ).rows.map(({ id, photos }) => `${String(id)} ${String(photos)}`);
    await f.say('김치찌개 기록 지워 줘.', [forget('김치찌개', 'record')]);
    expect(await stored()).toEqual([
      `${removed} 1`,
      `${kept} 1`,
      `${byHand} 1`,
    ]);
    expect([...phone.files.keys()]).toEqual([
      removedPhoto,
      keptPhoto,
      markedPhoto,
    ]);
    if (how === 'delete') await f.storage.deleteSession('session');
    else {
      const over = Date.now() + conversationChangeUndoMs + 1;
      jest.spyOn(Date, 'now').mockReturnValue(over);
      await f.say('안녕하세요.', [], { sessionId: 'elsewhere' });
    }
    expect(await stored()).toEqual([`${kept} 1`, `${byHand} 1`]);
    expect([...phone.files.keys()]).toEqual([keptPhoto, markedPhoto]);
  } finally {
    jest.restoreAllMocks();
    f.close();
  }
});

test('a meal that a conversation removed keeps its rows and photo while it can come back', async () => {
  const f = await conversationChangeFixture();
  const phone = phoneFor(f.database);
  const diet = createDietRepository(async () => f.database, phone.native);
  const meals = async () =>
    (await diet.loadDay('2026-12-07', week)).meals.map(({ meal }) => meal.id);
  const photo = preparedPhoto('a', '2026-12-07T03:34:10.000Z');
  phone.store(photo.id);
  const drafts = [{ key: photo.id, photos: [photo] }];
  try {
    await diet.saveDrafts(drafts, mealIdsFor(drafts), new Date().toISOString());
    const saved = await meals();
    expect(saved).toHaveLength(1);

    const first = await f.say('그 식사 기록은 지워줘.', [
      forget('식사', 'record'),
    ]);
    expect(first.lines[0]).toMatchObject({ item: 'record', undoable: true });
    expect(await meals()).toEqual([]);
    // The next start of the app clears removed meals, but not this one.
    const later = () => new Date(Date.now() + 60_000).toISOString();
    await diet.recover(later());
    expect(phone.files.has(photo.id)).toBe(true);
    expect(await undoConversationChange(f.database, first.lines[0]!.id)).toBe(
      true,
    );
    expect(await meals()).toEqual(saved);

    const again = await f.say('그 식사 기록은 지워줘.', [
      forget('식사', 'record'),
    ]);
    const over = Date.now() + conversationChangeUndoMs + 1;
    jest.spyOn(Date, 'now').mockReturnValue(over);
    await diet.recover(new Date(over).toISOString());
    expect(phone.files.has(photo.id)).toBe(false);
    expect(await undoConversationChange(f.database, again.lines[0]!.id)).toBe(
      false,
    );
    expect(await meals()).toEqual([]);
  } finally {
    jest.restoreAllMocks();
    f.close();
  }
});

test('a file failure keeps the committed deletion and retries the orphan later', async () => {
  const f = await conversationChangeFixture();
  const phone = phoneFor(f.database);
  const meal = await addMeal(f.database, ['김치찌개'], localTime(-1, 12).at);
  const photo = (await readMeal(f.database, meal))!.photos[0]!.id;
  phone.store(photo);
  const discard = jest
    .spyOn(phone.native, 'discardPhotos')
    .mockRejectedValueOnce(new Error('File protection changed.'));
  try {
    await f.say('김치찌개 기록 지워 줘.', [forget('김치찌개', 'record')]);
    expect(discard).not.toHaveBeenCalled();
    await f.storage.deleteSession('session');
    expect(
      (
        await f.database.execute('SELECT id FROM meal_entries WHERE id = ?', [
          meal,
        ])
      ).rows,
    ).toEqual([]);
    expect(phone.files.has(photo)).toBe(true);
    await cleanUpConversationMealPhotos(f.database);
    expect(discard).toHaveBeenCalledTimes(2);
    expect(phone.files.has(photo)).toBe(false);
  } finally {
    f.close();
  }
});
