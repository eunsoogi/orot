import {
  conversationChangeFixture,
  forget,
} from '../../storage/testSupport/conversationChangeFixture';
import { readMeal } from '@orot/storage';
import { cleanUpConversationMealPhotos } from '../../storage/conversationMealPhotoCleanup';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import { isCurrentLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { mealPhotoNative } from '../mealPhotoNative';
import {
  addMeal,
  localTime,
} from '../../storage/testSupport/conversationRecords';
import { fakeNative } from '../testSupport/dietTestSupport';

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

test('a conversation deletes the requested meal and its photos immediately after commit', async () => {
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
    const removedPhoto = (await readMeal(f.database, removed))!.photos[0]!.id;
    const keptPhoto = (await readMeal(f.database, kept))!.photos[0]!.id;
    phone.store(removedPhoto);
    phone.store(keptPhoto);
    // A stale cleanup entry must not remove a photo that another meal owns.
    await f.database.execute(
      'INSERT INTO conversation_meal_photo_cleanup (photo_id) VALUES (?)',
      [keptPhoto],
    );
    const discard = jest
      .mocked(phone.native.discardPhotos)
      .getMockImplementation()!;
    jest.spyOn(phone.native, 'discardPhotos').mockImplementation(async ids => {
      const { rows } = await f.database.execute(
        'SELECT id FROM meal_entries WHERE id = ?',
        [removed],
      );
      expect(rows).toEqual([]);
      return discard(ids);
    });
    const { lines } = await f.say('김치찌개 기록 지워 줘.', [
      forget('김치찌개', 'record'),
    ]);
    expect(lines).toMatchObject([{ action: 'forget', state: 'done' }]);
    expect(await readMeal(f.database, kept)).not.toBeNull();
    expect([...phone.files.keys()]).toEqual([keptPhoto]);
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
    expect(discard).toHaveBeenCalledTimes(1);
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
