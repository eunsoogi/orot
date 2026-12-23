import type { ConversationPhotoReply } from '../../aiFeatures/integration/conversationModelPhotoInput';
import { createMealMenuAnalysisAccess } from '../mealMenuAnalysisAccess';
import { recognitionTarget } from '../mealMenuRecognitionGate';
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

/** The second of three requests never answers; the app is in the background meanwhile. */
async function cutOff(resendCutOff?: boolean) {
  jest.useFakeTimers();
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
      ? new Promise<ConversationPhotoReply>(() => {})
      : text('김밥'),
  );
  await f.consent.grant(recognitionTarget(photo.input));
  const running = run(photo, ['meal'], { access: state.access, resendCutOff });
  await jest.advanceTimersByTimeAsync(1000);
  move(true);
  await jest.advanceTimersByTimeAsync(60_000);
  expect(photo.send).toHaveBeenCalledTimes(2);
  move(false);
  const result = await running;
  const ids = photos.map(item => item.id);
  const asked = f.photoSource.cleanPhotos.mock.calls.map(([group]) =>
    group.map(id => ids.indexOf(id)),
  );
  return { asked, outcome: result.outcomes[0] };
}

test('time spent away is not a timeout, and the cut-off photos are sent again', async () => {
  const { asked, outcome } = await cutOff();
  expect(asked).toEqual([[0, 1, 2], [3, 4, 5], [3, 4, 5], [6]]);
  expect(outcome).toMatchObject({ status: 'found', usedCount: 7 });
});

test('with the one switch off, the cut-off photos are left out and the rest go on', async () => {
  const { asked, outcome } = await cutOff(false);
  expect(asked).toEqual([[0, 1, 2], [3, 4, 5], [6]]);
  expect(outcome).toMatchObject({
    status: 'found',
    photoCount: 7,
    usedCount: 4,
  });
});
