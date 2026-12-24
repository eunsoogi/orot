import { markMealDeleted, readMeal, removeMealPhoto } from '@orot/storage';
import type { ConversationPhotoReply } from '../../aiFeatures/integration/conversationModelPhotoInput';
import { manualMenuItem } from '../mealEdits';
import type { MealMenuPhotoProgress } from '../mealMenuRecognition';
import { recognitionTarget } from '../mealMenuRecognitionGate';
import {
  mealRecognitionRunner,
  text,
} from '../testSupport/mealMenuRecognitionRunner';
import {
  bytes,
  cleanJpeg,
  fakePhotoInput,
  lookupFixture,
  lookupNow,
} from '../testSupport/mealMenuRecognitionTestSupport';

/** All photos of a meal go out in consecutive bounded requests, with synthetic answers. */
let f: Awaited<ReturnType<typeof lookupFixture>>;
beforeEach(async () => {
  f = await lookupFixture();
});
afterEach(() => {
  jest.useRealTimers();
  f.close();
});
const run = mealRecognitionRunner(() => f);
const meal = async () => (await readMeal(f.database, 'meal'))!;
const names = async () => (await meal()).meal.menuItems.map(item => item.name);
const jpegs = (count: number) =>
  Array.from({ length: count }, (_, index) => cleanJpeg(index));

async function mealWith(
  photos: number,
  reply: (request: number) => ReturnType<Parameters<typeof fakePhotoInput>[0]>,
  menu: string[] = [],
) {
  const saved = await f.addMeal('meal', {
    photos,
    menu: menu.map(manualMenuItem),
  });
  const order = new Map(saved.photos.map(photo => [photo.id, photo.order]));
  f.photoSource.cleanPhotos.mockImplementation(async ids =>
    ids.map(id => cleanJpeg(order.get(id)!)),
  );
  const photo = fakePhotoInput(() => reply(photo.send.mock.calls.length));
  await f.consent.grant(recognitionTarget(photo.input));
  const groups = () => photo.send.mock.calls.map(([call]) => call.jpegBase64s);
  return { photo, groups };
}

test.each([
  [1, 1],
  [3, 1],
  [4, 2],
  [7, 3],
  [30, 10],
])(
  'a meal with %i photos sends each once, in order',
  async (count, requests) => {
    const { photo, groups } = await mealWith(count, () => text('김밥'));
    const result = await run(photo, ['meal']);
    expect(groups()).toHaveLength(requests);
    expect(groups().every(group => group.length <= 3)).toBe(true);
    expect(groups().flat()).toEqual(jpegs(count));
    expect(result.outcomes).toMatchObject([
      { status: 'found', added: 1, sentCount: count, usedCount: count },
    ]);
    expect(await names()).toEqual(['김밥']);
    expect((await meal()).menuRecognition).toEqual({
      status: 'complete',
      finishedAt: lookupNow,
    });
  },
);

test('a photo over the 4MB bound goes out first in the next request', async () => {
  const { photo, groups } = await mealWith(4, () => text('김밥'));
  const large = (order: number) => {
    const photoBytes = bytes.alloc(2 * 1024 * 1024 - 3, order);
    [0xff, 0xd8, 0xff].forEach((value, index) => (photoBytes[index] = value));
    return photoBytes.toString('base64');
  };
  const { photos } = (await f.store.readMeal('meal'))!;
  const order = new Map(photos.map(item => [item.id, item.order]));
  f.photoSource.cleanPhotos.mockImplementation(async ids =>
    ids.map(id => large(order.get(id)!)),
  );
  await run(photo, ['meal']);
  expect(groups().map(group => group.length)).toEqual([2, 2]);
  expect(groups().flat()).toEqual([0, 1, 2, 3].map(large));

  // Two large photos fill a request, so even three need a second one and say so.
  await removeMealPhoto(f.database, 'meal', photos[3]!.id);
  const seen: MealMenuPhotoProgress[] = [];
  await run(photo, ['meal'], { onPhotos: progress => seen.push(progress) });
  expect(
    seen.map(({ photoCount, reached, split }) => [photoCount, reached, split]),
  ).toEqual([
    [3, 2, true],
    [3, 2, true],
    [3, 3, true],
    [3, 3, true],
  ]);
});

test('a name only on the last of 30 photos is filled in once beside existing names', async () => {
  const { photo } = await mealWith(
    30,
    request => text(request === 10 ? '비빔밥\n김치찌개' : '김치 찌개\n된장국'),
    ['된장국'],
  );
  await run(photo, ['meal']);
  expect(await names()).toEqual(['된장국', '김치 찌개', '비빔밥']);
});

test('photos without food do not end the meal, and a last empty answer completes it', async () => {
  const { photo } = await mealWith(7, request =>
    text(request === 2 ? '김밥' : '없음'),
  );
  const result = await run(photo, ['meal']);
  expect(result.outcomes).toMatchObject([
    { status: 'found', added: 1, usedCount: 7 },
  ]);
  expect((await meal()).menuRecognition).toMatchObject({ status: 'complete' });
});

test('30 seconds end one waiting request, not the time the other requests took', async () => {
  jest.useFakeTimers();
  const { photo } = await mealWith(7, request =>
    request < 3
      ? new Promise<ConversationPhotoReply>(resolve =>
          setTimeout(() => resolve(text(`음식${request}번`)), 25_000),
        )
      : new Promise<ConversationPhotoReply>(() => {}),
  );
  const running = run(photo, ['meal']);
  await jest.advanceTimersByTimeAsync(25_000);
  await jest.advanceTimersByTimeAsync(25_000);
  expect(photo.send).toHaveBeenCalledTimes(3);
  await jest.advanceTimersByTimeAsync(30_000);
  expect((await running).outcomes).toMatchObject([
    { status: 'found', added: 2, photoCount: 7, usedCount: 6 },
  ]);
  expect(await names()).toHaveLength(2);
});

test('a failed request keeps the names of the earlier ones and sends no more', async () => {
  const { photo } = await mealWith(7, request =>
    request === 1 ? text('김밥') : { status: 'failed', reason: 'unavailable' },
  );
  const result = await run(photo, ['meal']);
  expect(photo.send).toHaveBeenCalledTimes(2);
  expect(result).toMatchObject({
    status: 'finished',
    outcomes: [{ status: 'found', added: 1, usedCount: 3 }],
  });
  expect(await names()).toEqual(['김밥']);
});

test.each(['auth', 'quota', 'offline'] as const)(
  '%s after a found name still stops the run and stays on the meal',
  async reason => {
    const { photo } = await mealWith(7, request =>
      request === 1 ? text('김밥') : { status: 'failed', reason },
    );
    await f.addMeal('next');
    const result = await run(photo, ['meal', 'next']);
    expect(photo.send).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      status: 'stopped',
      stopReason: reason,
      outcomes: [{ status: 'found', usedCount: 3 }],
    });
    expect(await names()).toEqual(['김밥']);
    expect((await meal()).menuRecognition).toMatchObject({ reason });
  },
);

test('skipping keeps the names found so far and reports how many photos were used', async () => {
  const controller = new AbortController();
  const { photo } = await mealWith(7, request => {
    if (request === 1) return text('김밥');
    controller.abort();
    return { status: 'cancelled' };
  });
  const progress: MealMenuPhotoProgress[] = [];
  const result = await run(photo, ['meal'], {
    signal: controller.signal,
    onPhotos: next => progress.push(next),
  });
  expect(progress.map(item => [item.reached, item.soFar?.usedCount])).toEqual([
    [3, undefined],
    [3, 3],
    [6, 3],
  ]);
  expect(result).toMatchObject({
    status: 'skipped',
    outcomes: [{ added: 1, photoCount: 7, usedCount: 3 }],
  });
  expect(await names()).toEqual(['김밥']);
  expect((await meal()).menuRecognition).toBeNull();
});

test('withdrawing the agreement between two requests sends no further photo', async () => {
  const { photo, groups } = await mealWith(7, async () => {
    await f.receipts.clear();
    return text('김밥');
  });
  expect((await run(photo, ['meal'])).status).toBe('not_consented');
  expect(groups()).toEqual([jpegs(3)]);
});

test('a photo removed between two requests is not sent, and a deleted meal gets no more', async () => {
  const { photo, groups } = await mealWith(5, async () => {
    const { photos } = (await f.store.readMeal('meal'))!;
    if (photos.length === 5)
      await removeMealPhoto(f.database, 'meal', photos[3]!.id);
    return text('김밥');
  });
  const result = await run(photo, ['meal']);
  expect(groups()).toEqual([jpegs(3), [cleanJpeg(4)]]);
  expect(result.outcomes).toMatchObject([{ photoCount: 4, usedCount: 4 }]);

  const deleted = await f.addMeal('deleted', { photos: 5 });
  const second = fakePhotoInput(async () => {
    await markMealDeleted(f.database, deleted.meal.id, lookupNow);
    return text('없음');
  });
  expect((await run(second, ['deleted'])).status).toBe('skipped');
  expect(second.send).toHaveBeenCalledTimes(1);
});
