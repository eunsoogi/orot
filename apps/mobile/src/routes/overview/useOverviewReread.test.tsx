import { act, renderHook } from '@testing-library/react-native';
import type { HeartPanelState } from './overviewHeartReading';
import { overviewLoadingTiming } from './useOverviewLoadingDisplay';
import { useOverviewReread } from './useOverviewReread';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test('reread() reports whether each tap started a re-read', async () => {
  const retry = jest.fn();
  const hook = await renderHook(
    ({ state }: { state: HeartPanelState }) => useOverviewReread(state, retry),
    { initialProps: { state: 'failed' as HeartPanelState } },
  );
  const tap = async () => {
    let started: boolean | undefined;
    await act(async () => {
      started = hook.result.current.reread();
    });
    return started;
  };

  // The first tap starts a read; a second tap in the same burst is ignored.
  expect(await tap()).toBe(true);
  expect(await tap()).toBe(false);
  // Still ignored while the producer shows the read, up to the time-out.
  await hook.rerender({ state: 'refreshing' });
  await act(async () =>
    jest.advanceTimersByTime(overviewLoadingTiming.timeout - 1),
  );
  expect(await tap()).toBe(false);
  // The shared time-out releases the lock, so the next tap starts a read.
  await act(async () => jest.advanceTimersByTime(1));
  expect(await tap()).toBe(true);
  // Once that read settles, a tap starts another one.
  await hook.rerender({ state: 'ready' });
  expect(await tap()).toBe(true);
  expect(retry).toHaveBeenCalledTimes(3);
});
