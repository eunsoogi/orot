import { readMeal } from '@orot/storage';
import {
  runMealMenuRecognition,
  type MealMenuRecognitionInput,
} from '../mealMenuRecognition';
import { recognitionTarget } from '../mealMenuRecognitionGate';
import type { ConversationPhotoReply } from '../../aiFeatures/integration/conversationModelPhotoInput';
import {
  fakePhotoInput,
  lookupFixture,
  lookupNow,
} from '../testSupport/mealMenuRecognitionTestSupport';

/** Consent, skip and duplicate guards checked for every meal of a run. */
type Fixture = Awaited<ReturnType<typeof lookupFixture>>;
let f: Fixture;
beforeEach(async () => {
  f = await lookupFixture();
});
afterEach(() => f.close());

const text = (value: string): ConversationPhotoReply => ({
  status: 'text',
  text: value,
});
const run = (
  photo: ReturnType<typeof fakePhotoInput>,
  mealIds: string[],
  overrides: Partial<MealMenuRecognitionInput> = {},
) =>
  runMealMenuRecognition({
    mealIds,
    photoInput: photo.input,
    consent: f.consent,
    store: f.store,
    photos: f.photoSource,
    signal: new AbortController().signal,
    isCurrent: () => true,
    now: () => lookupNow,
    ...overrides,
  });
const agree = (photo: ReturnType<typeof fakePhotoInput>) =>
  f.consent.grant(recognitionTarget(photo.input));
const state = async (id: string) =>
  (await readMeal(f.database, id))!.menuRecognition;
const names = async (id: string) =>
  (await readMeal(f.database, id))!.meal.menuItems.map(item => item.name);

test('consent revoked during a run stops it before the next meal is sent', async () => {
  await f.addMeal('a');
  await f.addMeal('b');
  const photo = fakePhotoInput(async () => {
    await f.receipts.clear();
    return text('김밥');
  });
  await agree(photo);
  const result = await run(photo, ['a', 'b']);
  expect(photo.send).toHaveBeenCalledTimes(1);
  expect(result).toMatchObject({
    status: 'not_consented',
    outcomes: [{ mealId: 'a', status: 'found' }],
  });
  expect(await names('b')).toEqual([]);
  expect(await state('b')).toBeNull();
});

test('a skip between two meals sends nothing more', async () => {
  await f.addMeal('a');
  await f.addMeal('b');
  const controller = new AbortController();
  const photo = fakePhotoInput(() => text('김밥'));
  await agree(photo);
  const result = await run(photo, ['a', 'b'], {
    signal: controller.signal,
    onProgress: () => controller.abort(),
  });
  expect(photo.send).toHaveBeenCalledTimes(1);
  expect(result.status).toBe('skipped');
  expect(await state('b')).toBeNull();
});

test('a meal listed twice is sent once and counted once', async () => {
  await f.addMeal('a');
  const progress = jest.fn();
  const photo = fakePhotoInput(() => text('김밥'));
  await agree(photo);
  const result = await run(photo, ['a', 'a'], { onProgress: progress });
  expect(photo.send).toHaveBeenCalledTimes(1);
  expect(result.outcomes).toHaveLength(1);
  expect(progress.mock.calls).toEqual([[1, 1]]);
});

test('two runs for the same meal at once send it once', async () => {
  await f.addMeal('a');
  const photo = fakePhotoInput(
    () => new Promise(resolve => setTimeout(() => resolve(text('김밥')), 10)),
  );
  await agree(photo);
  await Promise.all([run(photo, ['a']), run(photo, ['a'])]);
  expect(photo.send).toHaveBeenCalledTimes(1);
  expect(await names('a')).toEqual(['김밥']);
  // The lock is released: a later lookup of the same meal is sent again.
  await run(photo, ['a']);
  expect(photo.send).toHaveBeenCalledTimes(2);
});

test('no usable photo or an unknown model failure is "unavailable" and leaves no state', async () => {
  await f.addMeal('a');
  await f.addMeal('b');
  const photo = fakePhotoInput(() => ({
    status: 'failed',
    reason: 'unavailable',
  }));
  await agree(photo);
  f.photoSource.cleanPhotos.mockResolvedValueOnce([]);
  const result = await run(photo, ['a', 'b']);
  expect(result).toEqual({
    status: 'finished',
    outcomes: [
      {
        mealId: 'a',
        status: 'failed',
        reason: 'unavailable',
        photoCount: 1,
        sentCount: 0,
        usedCount: 0,
      },
      {
        mealId: 'b',
        status: 'failed',
        reason: 'unavailable',
        photoCount: 1,
        sentCount: 1,
        usedCount: 0,
      },
    ],
  });
  expect(photo.send).toHaveBeenCalledTimes(1);
  expect(await state('a')).toBeNull();
  expect(await state('b')).toBeNull();
});
