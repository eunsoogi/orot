import { readMeal } from '@orot/storage';
import { manualMenuItem } from '../mealEdits';
import {
  runMealMenuRecognition,
  type MealMenuRecognitionInput,
} from '../mealMenuRecognition';
import { recognitionTarget } from '../mealMenuRecognitionGate';
import { MEAL_MENU_RECOGNITION_PROMPT } from '../mealMenuRecognitionResponse';
import type { ConversationPhotoReply } from '../../aiFeatures/integration/conversationModelPhotoInput';
import {
  cleanJpeg,
  fakePhotoInput,
  lookupFixture,
  lookupNow,
} from '../testSupport/mealMenuRecognitionTestSupport';

type Fixture = Awaited<ReturnType<typeof lookupFixture>>;
let f: Fixture;
beforeEach(async () => {
  f = await lookupFixture();
});
afterEach(() => {
  jest.useRealTimers();
  f.close();
});

const text = (value: string): ConversationPhotoReply => ({
  status: 'text',
  text: value,
});

async function run(
  photo: ReturnType<typeof fakePhotoInput>,
  mealIds: string[],
  overrides: Partial<MealMenuRecognitionInput> = {},
) {
  return runMealMenuRecognition({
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
}

const agree = (photo: ReturnType<typeof fakePhotoInput>) =>
  f.consent.grant(recognitionTarget(photo.input));
const stored = async (id: string) => (await readMeal(f.database, id))!;

test('nothing is sent and nothing changes before consent', async () => {
  await f.addMeal('meal-1');
  const photo = fakePhotoInput(() => text('김치찌개'));
  await expect(run(photo, ['meal-1'])).resolves.toEqual({
    status: 'not_consented',
    outcomes: [],
  });
  expect(photo.send).not.toHaveBeenCalled();
  expect(f.photoSource.cleanPhotos).not.toHaveBeenCalled();
  expect((await stored('meal-1')).menuRecognition).toBeNull();
});

test('sends only the fixed instruction and the first three clean photos, then fills AI names', async () => {
  const { photos } = await f.addMeal('meal-1', {
    photos: 5,
    menu: [manualMenuItem('된장국')],
  });
  const photo = fakePhotoInput(() =>
    text('1. 김치찌개 - 450kcal\n2. 공기밥 (300칼로리)\n3. 된장 국'),
  );
  await agree(photo);
  const result = await run(photo, ['meal-1']);

  expect(f.photoSource.cleanPhotos).toHaveBeenCalledWith(
    photos.slice(0, 3).map(p => p.id),
  );
  expect(photo.send).toHaveBeenCalledTimes(1);
  const call = photo.send.mock.calls[0]![0];
  expect(Object.keys(call).sort()).toEqual([
    'isCurrent',
    'jpegBase64s',
    'prompt',
    'signal',
  ]);
  expect(call.prompt).toBe(MEAL_MENU_RECOGNITION_PROMPT);
  expect(call.jpegBase64s).toEqual([cleanJpeg(0), cleanJpeg(1), cleanJpeg(2)]);
  const wire = JSON.stringify({
    prompt: call.prompt,
    photos: call.jpegBase64s,
  });
  const meal = (await stored('meal-1')).meal;
  for (const leaked of [
    meal.occurredAt,
    '12:34',
    meal.slot,
    '3명',
    '된장국',
    'stamped',
  ])
    expect(wire).not.toContain(leaked);

  expect(result).toEqual({
    status: 'finished',
    outcomes: [
      {
        mealId: 'meal-1',
        status: 'found',
        added: 2,
        overflow: 0,
        photoCount: 5,
        sentCount: 3,
      },
    ],
  });
  const after = await stored('meal-1');
  expect(after.menuRecognition).toEqual({
    status: 'complete',
    finishedAt: lookupNow,
  });
  expect(
    after.meal.menuItems.map(item => [
      item.name,
      item.nameSource,
      item.nutritionSource,
    ]),
  ).toEqual([
    ['된장국', 'manual', null],
    ['김치찌개', 'ai', null],
    ['공기밥', 'ai', null],
  ]);
  expect(after.meal.partySize).toBe(3);
});

test('analyzes several meals one at a time and reports progress by finished meals', async () => {
  for (const id of ['a', 'b', 'c']) await f.addMeal(id);
  const replies = [
    text('김밥'),
    text('없음'),
    { status: 'failed', reason: 'unavailable' } as const,
  ];
  const photo = fakePhotoInput(() => replies.shift()!);
  await agree(photo);
  const progress: [number, number][] = [];
  const result = await run(photo, ['a', 'b', 'c'], {
    onProgress: (done, total) => progress.push([done, total]),
  });
  expect(progress).toEqual([
    [1, 3],
    [2, 3],
    [3, 3],
  ]);
  expect(result.status).toBe('finished');
  expect(result.outcomes.map(item => item.status)).toEqual([
    'found',
    'not_found',
    'failed',
  ]);
  expect((await stored('b')).menuRecognition).toMatchObject({
    reason: 'not_found',
  });
  // An unknown model failure is "unavailable": nothing usable came back, no state.
  expect(result.outcomes[2]).toMatchObject({ reason: 'unavailable' });
  expect((await stored('c')).menuRecognition).toBeNull();
});
