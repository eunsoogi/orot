import { readMeal } from '@orot/storage';
import type { ConversationPhotoReply } from '../../aiFeatures/integration/conversationModelPhotoInput';
import { recognitionTarget } from '../mealMenuRecognitionGate';
import type { MealMenuRecognitionRun } from '../mealMenuRecognition';
import {
  mealRecognitionRunner,
  text,
} from '../testSupport/mealMenuRecognitionRunner';
import {
  cleanJpeg,
  fakePhotoInput,
  lookupFixture,
} from '../testSupport/mealMenuRecognitionTestSupport';

/** Skipping is the way out of a wait without a limit, so it must work in every step. */
const TEN_MINUTES = 600_000;
let f: Awaited<ReturnType<typeof lookupFixture>>;
beforeEach(async () => {
  f = await lookupFixture();
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
  f.close();
});
const run = mealRecognitionRunner(() => f);

/** Waits ten minutes in the given step, skips, and reports what the run left behind. */
async function skipAfterTenMinutes(
  mealId: string,
  photo: ReturnType<typeof fakePhotoInput>,
  mealIds: readonly string[] = [mealId],
) {
  await f.addMeal(mealId, { photos: 7 });
  await f.consent.grant(recognitionTarget(photo.input));
  const controller = new AbortController();
  let result: MealMenuRecognitionRun | undefined;
  run(photo, [...mealIds], { signal: controller.signal }).then(
    ended => (result = ended),
    () => undefined,
  );
  await jest.advanceTimersByTimeAsync(TEN_MINUTES);
  expect(result).toBeUndefined();
  controller.abort();
  await jest.advanceTimersByTimeAsync(1);
  const stored = (await readMeal(f.database, mealId))!;
  return {
    result,
    state: stored.menuRecognition,
    names: stored.meal.menuItems.map(item => item.name),
  };
}

/** The same meal can be searched again at once, and every photo is asked. */
async function expectSearchWorks(mealId: string) {
  const again = fakePhotoInput(() => text('라면'));
  await f.consent.grant(recognitionTarget(again.input));
  const { outcomes } = await run(again, [mealId]);
  expect(outcomes).toMatchObject([{ status: 'found', usedCount: 7 }]);
  expect(again.send).toHaveBeenCalledTimes(3);
}

test.each([
  ['first', 1, [], 0],
  ['second', 2, ['김밥'], 3],
] as const)(
  'skipping while the %s request waits keeps the earlier names and frees the meal',
  async (step, request, names, usedCount) => {
    const photo = fakePhotoInput(() =>
      photo.send.mock.calls.length === request
        ? new Promise<ConversationPhotoReply>(() => {})
        : text('김밥'),
    );
    const left = await skipAfterTenMinutes(`request-${step}`, photo);
    expect(left.result?.status).toBe('skipped');
    expect(left.result?.outcomes[0]?.usedCount ?? 0).toBe(usedCount);
    expect(left).toMatchObject({ state: null, names });
    expect(photo.send.mock.calls[request - 1]![0].signal.aborted).toBe(true);
    await expectSearchWorks(`request-${step}`);
  },
);

test.each([
  ['first', 1, []],
  ['second', 2, ['김밥']],
] as const)(
  'skipping while the %s photos are being prepared ends at once and never sends them',
  async (step, group, names) => {
    const prepared: (() => void)[] = [];
    const prepare = f.photoSource.cleanPhotos.getMockImplementation()!;
    f.photoSource.cleanPhotos.mockImplementation(async ids => {
      if (f.photoSource.cleanPhotos.mock.calls.length !== group)
        return prepare(ids);
      await new Promise<void>(resolve => prepared.push(resolve));
      return ids.map(() => cleanJpeg(9));
    });
    const photo = fakePhotoInput(() => text('김밥'));
    const left = await skipAfterTenMinutes(`photos-${step}`, photo);
    expect(left.result?.status).toBe('skipped');
    expect(left).toMatchObject({ state: null, names });

    await expectSearchWorks(`photos-${step}`);
    // The native read has no cancel, so its photos can still arrive after the skip.
    prepared[0]!();
    await jest.advanceTimersByTimeAsync(1);
    expect(photo.send).toHaveBeenCalledTimes(group - 1);
  },
);

test('a silent request holds back the meals after it, and a skip frees every one of them', async () => {
  const mealIds = ['batch-done', 'batch-silent', 'batch-waiting'] as const;
  await f.addMeal(mealIds[0]);
  await f.addMeal(mealIds[2], { photos: 7 });
  const photo = fakePhotoInput(() =>
    photo.send.mock.calls.length === 1
      ? text('김밥')
      : new Promise<ConversationPhotoReply>(() => {}),
  );
  const left = await skipAfterTenMinutes(mealIds[1], photo, mealIds);
  expect(photo.send).toHaveBeenCalledTimes(2);
  expect(left.result).toMatchObject({
    status: 'skipped',
    outcomes: [{ mealId: mealIds[0], status: 'found' }],
  });
  expect(left).toMatchObject({ state: null, names: [] });
  const done = (await readMeal(f.database, mealIds[0]))!;
  expect(done.menuRecognition).toMatchObject({ status: 'complete' });
  expect(done.meal.menuItems.map(item => item.name)).toEqual(['김밥']);
  await expectSearchWorks(mealIds[1]);
  await expectSearchWorks(mealIds[2]);
});
