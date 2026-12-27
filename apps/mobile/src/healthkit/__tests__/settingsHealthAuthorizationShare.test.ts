import type { RecordRepository } from '@orot/storage';
import { deferred } from '../../../test-support/deferred';
import { joinSettingsHealthAuthorization } from '../settingsHealthAuthorizationOwner';

const repository = {} as RecordRepository;
const complete = { status: 'complete' as const, attemptedFeatures: [] };

/** Presses Sync for one screen; `ask` stands for the iOS permission request. */
function press(
  owner: () => boolean,
  ask: () => Promise<void>,
  notify = jest.fn(),
) {
  return joinSettingsHealthAuthorization({
    repository,
    owner,
    current: owner,
    notify,
    start: async settle => {
      await ask();
      settle();
      return complete;
    },
  });
}

test('a repeated press shares the pending permission request, and another screen waits until it ends', async () => {
  const prompt = deferred();
  const ask = jest.fn(() => prompt.promise);
  const screen = () => true;
  const first = press(screen, ask);
  const repeated = press(screen, ask);
  const askLater = jest.fn(async () => {});
  const other = press(() => true, askLater);
  await new Promise(setImmediate);
  expect(ask).toHaveBeenCalledTimes(1);
  expect(askLater).not.toHaveBeenCalled();

  prompt.resolve();
  await expect(Promise.all([first, repeated, other])).resolves.toEqual([
    complete,
    complete,
    complete,
  ]);
  expect(ask).toHaveBeenCalledTimes(1);
  expect(askLater).toHaveBeenCalledTimes(1);
});

test('a failed permission request is released, so the next press asks again', async () => {
  const failure = new Error('native request failed');
  const ask = jest
    .fn<Promise<void>, []>()
    .mockRejectedValueOnce(failure)
    .mockResolvedValueOnce();
  const screen = () => true;
  await expect(press(screen, ask)).rejects.toBe(failure);
  await expect(press(screen, ask)).resolves.toBe(complete);
  expect(ask).toHaveBeenCalledTimes(2);
});
