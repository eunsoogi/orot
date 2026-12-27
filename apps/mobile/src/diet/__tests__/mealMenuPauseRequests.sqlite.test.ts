import type { ConversationPhotoReply } from '../../aiFeatures/integration/conversationModelPhotoInput';
import { createMealMenuAnalysisAccess } from '../mealMenuAnalysisAccess';
import { recognitionTarget } from '../mealMenuRecognitionGate';
import { analyzeMealPhotos } from '../mealMenuRecognitionSend';
import {
  mealRecognitionRunner,
  text,
} from '../testSupport/mealMenuRecognitionRunner';
import {
  fakePhotoInput,
  lookupFixture,
} from '../testSupport/mealMenuRecognitionTestSupport';

let f: Awaited<ReturnType<typeof lookupFixture>>;
beforeEach(async () => {
  f = await lookupFixture();
});
afterEach(() => {
  jest.useRealTimers();
  f.close();
});
const run = mealRecognitionRunner(() => f);

/** The connection of the second of three requests breaks after a minute in the background. */
async function cutOff(resendCutOff?: boolean) {
  jest.useFakeTimers();
  let breakConnection: () => void = () => undefined;
  const device = { background: false };
  const state = createMealMenuAnalysisAccess({
    away: () => device.background,
    background: () => device.background,
    readable: async () => true,
  });
  const move = (background: boolean) => {
    device.background = background;
    state.phaseChanged();
  };
  const { photos } = await f.addMeal('meal', { photos: 7 });
  const photo = fakePhotoInput(() =>
    photo.send.mock.calls.length === 2
      ? new Promise<ConversationPhotoReply>(resolve => {
          breakConnection = () =>
            resolve({ status: 'failed', reason: 'unavailable' });
        })
      : text('김밥'),
  );
  await f.consent.grant(recognitionTarget(photo.input));
  const running = run(photo, ['meal'], { access: state.access, resendCutOff });
  await jest.advanceTimersByTimeAsync(1000);
  move(true);
  await jest.advanceTimersByTimeAsync(60_000);
  breakConnection();
  await jest.advanceTimersByTimeAsync(1);
  expect(photo.send).toHaveBeenCalledTimes(2);
  move(false);
  const result = await running;
  const ids = photos.map(item => item.id);
  const asked = f.photoSource.cleanPhotos.mock.calls.map(([group]) =>
    group.map(id => ids.indexOf(id)),
  );
  return { asked, outcome: result.outcomes[0] };
}

test('a connection lost while away is not a failure, and its photos are sent again', async () => {
  const { asked, outcome } = await cutOff();
  expect(asked).toEqual([[0, 1, 2], [3, 4, 5], [3, 4, 5], [6]]);
  expect(outcome).toMatchObject({ status: 'found', usedCount: 7 });
});

test.each(['offline', 'unavailable'] as const)(
  'a request that failed (%s) just before the app was left is not sent again',
  async reason => {
    const device = { background: false };
    let checks = 0;
    const state = createMealMenuAnalysisAccess({
      away: () => device.background,
      background: () => device.background,
      readable: async () => {
        // The app goes away while the run looks at the finished second request.
        if (photo.send.mock.calls.length === 2 && !checks++) {
          device.background = true;
          state.phaseChanged();
          setTimeout(() => {
            device.background = false;
            state.phaseChanged();
          }, 5);
        }
        return true;
      },
    });
    await f.addMeal('meal', { photos: 7 });
    const photo = fakePhotoInput(() =>
      photo.send.mock.calls.length === 2
        ? { status: 'failed', reason }
        : text('김밥'),
    );
    await f.consent.grant(recognitionTarget(photo.input));
    const { outcomes } = await run(photo, ['meal'], { access: state.access });
    expect(checks).toBeGreaterThan(0);
    expect(photo.send).toHaveBeenCalledTimes(2);
    expect(outcomes[0]).toMatchObject({ usedCount: 3, sentCount: 6 });
  },
);

test.each([true, false])(
  'photos that became ready are sent only with the app access open (%s)',
  async open => {
    const photo = fakePhotoInput(() => text('김밥'));
    await f.consent.grant(recognitionTarget(photo.input));
    const reply = await analyzeMealPhotos(
      { photoInput: photo.input, consent: f.consent, isCurrent: () => true },
      {
        live: () => true,
        consentValid: () => true,
        access: { open: () => open },
      },
      new AbortController().signal,
      async () => ['photo'],
    );
    expect(photo.send).toHaveBeenCalledTimes(open ? 1 : 0);
    expect(reply.valueOf()).toMatchObject({
      status: open ? 'text' : 'cancelled',
    });
  },
);

test('with the one switch off, the cut-off photos are left out and the rest go on', async () => {
  const { asked, outcome } = await cutOff(false);
  expect(asked).toEqual([[0, 1, 2], [3, 4, 5], [6]]);
  expect(outcome).toMatchObject({
    status: 'found',
    photoCount: 7,
    usedCount: 4,
  });
});
