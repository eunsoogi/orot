import { providerSuccess } from '@orot/model-runtime';
import { createPublicWebEvidence } from '../publicWebEvidence';
import {
  publicEvidenceFixture,
  publicResponse,
} from '../testSupport/publicWebEvidenceTestSupport';

// Fake elapsed time only. No timer ends a search; Stop does.
afterEach(() => jest.useRealTimers());

test('accepts the cited result of a provider that is silent for ten minutes', async () => {
  jest.useFakeTimers();
  const run = publicEvidenceFixture();
  run.search.mockImplementation(
    () =>
      new Promise(resolve => {
        setTimeout(() => resolve(providerSuccess(publicResponse)), 600_000);
      }),
  );
  const pending = createPublicWebEvidence(run)!.tool.search(run.request);
  const outcome = pending.then(
    value => value,
    () => 'rejected',
  );
  await jest.advanceTimersByTimeAsync(599_999);
  expect(run.search.mock.calls[0]![1]!.signal!.aborted).toBe(false);
  await jest.advanceTimersByTimeAsync(1);
  expect(await outcome).toMatchObject({
    items: [expect.objectContaining({ sourceKind: 'external_medical' })],
  });
  expect(run.search).toHaveBeenCalledTimes(1);
  expect(run.authorize).toHaveBeenCalledTimes(1);
  expect(jest.getTimerCount()).toBe(0);
});

test('Stop during the silence wins over a late provider result without retrying', async () => {
  jest.useFakeTimers();
  const run = publicEvidenceFixture();
  let finish!: (value: Awaited<ReturnType<typeof run.search>>) => void;
  run.search.mockImplementation(
    () =>
      new Promise(resolve => {
        finish = resolve;
      }),
  );
  const pending = createPublicWebEvidence({
    ...run,
    recoverUnavailable: true,
  })!.tool.search(run.request);
  const outcome = pending.then(
    () => 'published',
    () => 'cancelled',
  );
  await jest.advanceTimersByTimeAsync(600_000);
  run.controller.abort();
  expect(await outcome).toBe('cancelled');
  expect(run.search.mock.calls[0]![1]!.signal!.aborted).toBe(true);
  finish(providerSuccess(publicResponse));
  await Promise.resolve();
  expect(await outcome).toBe('cancelled');
  expect(run.search).toHaveBeenCalledTimes(1);
  expect(jest.getTimerCount()).toBe(0);
});
