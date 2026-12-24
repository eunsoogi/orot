import '../../../test-support/mocks/navigationLeaveRegistration';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { removeMealPhoto } from '@orot/storage';
import type { ConversationPhotoReply } from '../../aiFeatures/integration/conversationModelPhotoInput';
import { text } from '../testSupport/mealMenuRecognitionRunner';
import { mealMenuPauseFixture } from '../testSupport/mealMenuPauseFixture';

/** Leaving the app or a lock pauses the analysis; only the person ends it. */
let f: Awaited<ReturnType<typeof mealMenuPauseFixture>>;
beforeEach(async () => {
  f = await mealMenuPauseFixture();
});
afterEach(() => f.end());

type Held = Awaited<ReturnType<typeof f.openHeld>>;
const sent = (held: Held, ...groups: number[][]) =>
  waitFor(() => expect(held.sent()).toEqual(groups));
const ended = (usedCount: number, added: number) =>
  waitFor(() => {
    expect(f.actions.onBack).toHaveBeenCalledTimes(1);
    expect(f.session.getState().menuResult).toMatchObject({ usedCount, added });
  });
/** The first three photos are answered and the next three are on their way. */
async function secondRequest() {
  const held = await f.openHeld();
  await sent(held, [0, 1, 2]);
  await held.answer(text('김밥'));
  await sent(held, [0, 1, 2], [3, 4, 5]);
  return held;
}

describe.each(['inactive', 'background', 'lock'] as const)('%s', how => {
  test('keeps the screen and the names, and an answer that arrives meanwhile is not asked again', async () => {
    const held = await secondRequest();
    await f.leave(how);
    f.expectOpen();
    await held.answer(text('라면'));
    f.expectOpen();
    // Nothing new leaves the device until the return.
    expect(held.sent()).toHaveLength(2);
    expect(await f.names()).toContain('김밥');
    await f.comeBack();
    await sent(held, [0, 1, 2], [3, 4, 5], [6]);
    expect(await f.names()).toEqual(['김밥', '라면']);
    await held.answer(text('없음'));
    await ended(7, 2);
  });

  test('skipping after the return ends it with the names found so far', async () => {
    const held = await secondRequest();
    await f.leave(how);
    await f.comeBack();
    f.expectOpen();
    await fireEvent.press(screen.getByTestId('diet-analysis-skip'));
    await held.answer({ status: 'cancelled' });
    expect(f.actions.onBack).toHaveBeenCalledTimes(1);
    expect(held.sent()).toHaveLength(2);
    expect(await f.names()).toEqual(['김밥']);
  });
});

describe.each(['background', 'lock'] as const)('%s', how => {
  test.each<ConversationPhotoReply>([
    { status: 'cancelled' },
    { status: 'failed', reason: 'offline' },
    { status: 'failed', reason: 'unavailable' },
    { status: 'failed', reason: 'auth' },
  ])(
    'a request cut off without an answer (%j) is sent again, and only that one',
    async cut => {
      const held = await secondRequest();
      await f.leave(how);
      await held.answer(cut);
      expect(held.sent()).toHaveLength(2);
      f.expectOpen();
      await f.comeBack();
      await sent(held, [0, 1, 2], [3, 4, 5], [3, 4, 5]);
      await held.answer(text('라면'));
      await sent(held, [0, 1, 2], [3, 4, 5], [3, 4, 5], [6]);
      await held.answer(text('없음'));
      await ended(7, 2);
    },
  );

  test('the same request cut off twice is sent after each return, the others once', async () => {
    const held = await secondRequest();
    const groups = [
      [0, 1, 2],
      [3, 4, 5],
    ];
    for (let cuts = 0; cuts < 2; cuts++) {
      await f.leave(how);
      await held.answer({ status: 'cancelled' });
      f.expectOpen();
      // Nothing is sent again while the person is away.
      expect(held.sent()).toEqual(groups);
      await f.comeBack();
      groups.push([3, 4, 5]);
      await sent(held, ...groups);
    }
    await held.answer(text('라면'));
    await sent(held, ...groups, [6]);
    await held.answer(text('없음'));
    await ended(7, 2);
  });

  test.each<ConversationPhotoReply>([
    { status: 'failed', reason: 'quota' },
    { status: 'failed', reason: 'auth', answered: true },
    { status: 'failed', reason: 'unavailable', answered: true },
  ])(
    'an error the service replied with (%j) is an answer and is not asked again',
    async reply => {
      const held = await secondRequest();
      await f.leave(how);
      await held.answer(reply);
      await f.comeBack();
      await ended(3, 1);
      expect(held.sent()).toHaveLength(2);
    },
  );

  test('a withdrawn agreement sends nothing after the return', async () => {
    const held = await secondRequest();
    await f.leave(how);
    await held.answer({ status: 'cancelled' });
    await f.receipts.clear();
    await f.comeBack();
    await ended(3, 1);
    expect(held.sent()).toHaveLength(2);
    expect(await f.names()).toEqual(['김밥']);
  });

  test('a photo removed meanwhile is not sent again', async () => {
    const held = await secondRequest();
    await f.leave(how);
    await held.answer({ status: 'cancelled' });
    const { photos } = (await f.store.readMeal('meal'))!;
    await removeMealPhoto(f.database, 'meal', photos[3]!.id);
    await f.comeBack();
    await sent(held, [0, 1, 2], [3, 4, 5], [4, 5, 6]);
  });
});

test('an answer that cannot be saved while locked is saved after the unlock', async () => {
  const held = await secondRequest();
  const saved = f.store.complete.bind(f.store);
  let broken = true;
  jest.spyOn(f.store, 'complete').mockImplementation(async (...args) => {
    if (!broken) return saved(...args);
    broken = false;
    // The files close just before the lock is reported.
    f.leaveNow('lock');
    throw new Error('Protected data is unavailable.');
  });
  await held.answer(text('라면'));
  f.expectOpen();
  expect(held.sent()).toHaveLength(2);
  await f.comeBack();
  await sent(held, [0, 1, 2], [3, 4, 5], [6]);
  expect(await f.names()).toEqual(['김밥', '라면']);
});
