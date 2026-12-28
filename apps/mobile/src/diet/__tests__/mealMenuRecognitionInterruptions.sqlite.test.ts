import {
  mealRecognitionRunner,
  text,
} from '../testSupport/mealMenuRecognitionRunner';
import { readMeal } from '@orot/storage';
import { manualMenuItem } from '../mealEdits';
import { recognitionTarget } from '../mealMenuRecognitionGate';
import {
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

const run = mealRecognitionRunner(() => f);

const agree = (photo: ReturnType<typeof fakePhotoInput>) =>
  f.consent.grant(recognitionTarget(photo.input));
const stored = async (id: string) => (await readMeal(f.database, id))!;

test('skipping stops the request, keeps earlier menus and leaves no running state', async () => {
  await f.addMeal('a');
  await f.addMeal('b', { menu: [manualMenuItem('라면')] });
  await f.addMeal('c');
  const controller = new AbortController();
  const photo = fakePhotoInput(call => {
    if (photo.send.mock.calls.length === 1) return text('김밥');
    return new Promise(resolve => {
      call.signal.addEventListener('abort', () =>
        resolve({ status: 'cancelled' }),
      );
      controller.abort();
    });
  });
  await agree(photo);
  const result = await run(photo, ['a', 'b', 'c'], {
    signal: controller.signal,
  });
  expect(result.status).toBe('skipped');
  expect(result.outcomes).toHaveLength(1);
  expect(photo.send).toHaveBeenCalledTimes(2);
  expect((await stored('a')).meal.menuItems.map(item => item.name)).toEqual([
    '김밥',
  ]);
  expect((await stored('b')).menuRecognition).toBeNull();
  expect((await stored('b')).meal.menuItems.map(item => item.name)).toEqual([
    '라면',
  ]);
  expect((await stored('c')).menuRecognition).toBeNull();
});

test('a model or account change during the lookup counts as skipped', async () => {
  await f.addMeal('a');
  let current = true;
  const photo = fakePhotoInput(() => {
    current = false;
    return { status: 'cancelled' };
  });
  await agree(photo);
  const result = await run(photo, ['a'], { isCurrent: () => current });
  expect(result).toEqual({ status: 'skipped', outcomes: [] });
  expect((await stored('a')).menuRecognition).toBeNull();
});

test('a request that fails after ten minutes still ends only its own meal', async () => {
  jest.useFakeTimers();
  await f.addMeal('slow');
  await f.addMeal('next');
  const photo = fakePhotoInput(() =>
    photo.send.mock.calls.length === 1
      ? new Promise(resolve =>
          setTimeout(
            () => resolve({ status: 'failed', reason: 'unavailable' }),
            600_000,
          ),
        )
      : text('비빔밥'),
  );
  await agree(photo);
  const running = run(photo, ['slow', 'next'], { now: () => lookupNow });
  await jest.advanceTimersByTimeAsync(599_000);
  expect((await stored('slow')).menuRecognition).toMatchObject({
    status: 'running',
  });
  await jest.advanceTimersByTimeAsync(1000);
  const result = await running;
  expect(result.outcomes.map(item => item.status)).toEqual(['failed', 'found']);
  expect(result.outcomes[0]).toMatchObject({ reason: 'unavailable' });
  expect((await stored('slow')).menuRecognition).toBeNull();
  expect((await stored('slow')).meal.menuItems).toEqual([]);
});

test.each(['auth', 'quota', 'offline'] as const)(
  '%s stops the remaining meals without sending them',
  async reason => {
    for (const id of ['a', 'b', 'c']) await f.addMeal(id);
    const photo = fakePhotoInput(() => ({ status: 'failed', reason }));
    await agree(photo);
    const result = await run(photo, ['a', 'b', 'c']);
    expect(result).toMatchObject({ status: 'stopped', stopReason: reason });
    expect(photo.send).toHaveBeenCalledTimes(1);
    expect((await stored('a')).menuRecognition).toMatchObject({ reason });
    expect((await stored('b')).menuRecognition).toBeNull();
  },
);

test('a repeated lookup adds no duplicate and respects names typed meanwhile', async () => {
  await f.addMeal('a', { menu: [manualMenuItem('김치 찌개')] });
  const photo = fakePhotoInput(() => text('김치찌개\n계란말이'));
  await agree(photo);
  await run(photo, ['a']);
  await run(photo, ['a']);
  expect(
    (await stored('a')).meal.menuItems.map(item => [
      item.name,
      item.nameSource,
    ]),
  ).toEqual([
    ['김치 찌개', 'manual'],
    ['계란말이', 'ai'],
  ]);
});

test('a refusal is "not found" and an unreadable photo is reported without sending', async () => {
  await f.addMeal('a');
  await f.addMeal('b');
  const photo = fakePhotoInput(() => ({ status: 'failed', reason: 'refused' }));
  await agree(photo);
  f.photoSource.cleanPhotos.mockRejectedValueOnce(new Error('missing'));
  const result = await run(photo, ['a', 'b']);
  expect(result.outcomes).toEqual([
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
      status: 'not_found',
      photoCount: 1,
      sentCount: 1,
      usedCount: 0,
    },
  ]);
  expect(photo.send).toHaveBeenCalledTimes(1);
});
