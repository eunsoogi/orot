import { deferred } from '../../../test-support/deferred';
import { prepareDietNeighbours } from '../prepareDietNeighbours';

it('does not start a neighbour before idle and does not continue after visible ownership changes', async () => {
  const held = deferred();
  const native = new AbortController();
  let owner = true;
  let idle: (() => void) | undefined;
  let run: Promise<void> | undefined;
  const first = jest.fn(async () => held.promise);
  const scheduled = jest.fn();
  const stop = prepareDietNeighbours(
    ['2026-12-15', '2026-12-17'],
    (next) => {
      idle = next;
      return scheduled;
    },
    (load) => {
      run = load(native.signal);
      return () => native.abort();
    },
    () => owner,
    first,
  );
  expect(first).not.toHaveBeenCalled();
  idle?.();
  expect(first).toHaveBeenCalledTimes(1);
  owner = false;
  stop();
  expect(scheduled).toHaveBeenCalled();
  expect(native.signal.aborted).toBe(true);
  held.resolve();
  await run;
  expect(first).toHaveBeenCalledTimes(1);
});

it('ignores an idle callback that was queued before the day was retired', () => {
  let pending: (() => void) | undefined;
  const start = jest.fn();
  const stop = prepareDietNeighbours(
    ['2026-12-15'],
    (callback) => {
      pending = callback;
      return () => {};
    },
    start,
    () => true,
    jest.fn(),
  );
  stop();
  pending?.();
  expect(start).not.toHaveBeenCalled();
});
