import '../testSupport/mockEmptyMetrics';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { captureDisplayTransitions } from '../../../test-support/displayTransitions';
import { notifyWorkoutImportCommitted } from '../../healthkit/workoutImportEvents';
import { readIsolatedOverview } from '../../storage/secureDatabase';
import { loadOverviewMetrics } from './metricLoader';
import type { OverviewMetricProjection } from './metricProjection';
import { useOverviewMetrics } from './useOverviewMetrics';

let mockFocused = true;
let mockCheckpoint: { value: string } | null = null;
jest.mock('@react-navigation/native', () =>
  require('../../../test-support/navigationMock').navigationMock(
    () => mockFocused,
  ),
);
jest.mock('../../storage/secureDatabase', () =>
  require('../../../test-support/secureDatabaseMock').unavailableOverviewMock(
    () => mockCheckpoint,
    (entry: { value: string }) => {
      mockCheckpoint = entry;
    },
  ),
);

jest.mock('./selectedOverviewSnapshot', () =>
  jest.requireActual('../testSupport/overviewSnapshotMock').snapshotMock(),
);

let app: ReturnType<typeof captureDisplayTransitions>;

// Every test starts from the same reads, focus and phase. A failed assertion
// must not leave queued results or a hidden tab for the next test.
beforeEach(() => {
  mockFocused = true;
  mockCheckpoint = null;
  jest
    .mocked(readIsolatedOverview)
    .mockReset()
    .mockResolvedValue('unavailable');
  jest
    .mocked(loadOverviewMetrics)
    .mockReset()
    .mockResolvedValue({ metrics: {}, quantityTruncated: false });
  app = captureDisplayTransitions();
});
afterEach(() => {
  app.restore();
  jest.useRealTimers();
});

/** Move only the recovery clock. `waitFor` also advances fake timers, so the
 * recovery tests use this instead and assert each step directly. */
const elapse = (ms: number) =>
  act(async () => jest.advanceTimersByTimeAsync(ms));

test('defers a real committed workout until foreground, without speculative refresh', async () => {
  const hook = await renderHook(() => useOverviewMetrics());
  await waitFor(() => expect(hook.result.current.state).toBe('ready'));
  AppState.currentState = 'background';
  await act(async () => notifyWorkoutImportCommitted());
  expect(loadOverviewMetrics).toHaveBeenCalledTimes(1);
  await act(async () => app.move('active'));
  await waitFor(() => expect(loadOverviewMetrics).toHaveBeenCalledTimes(2));
  await act(async () => app.move('active'));
  expect(loadOverviewMetrics).toHaveBeenCalledTimes(2);
});

test('does not let an older refresh overwrite a later saved selection', async () => {
  let finish!: (
    result: Awaited<ReturnType<typeof loadOverviewMetrics>>,
  ) => void;
  const pending = new Promise<Awaited<ReturnType<typeof loadOverviewMetrics>>>(
    resolve => {
      finish = resolve;
    },
  );
  jest
    .mocked(loadOverviewMetrics)
    .mockResolvedValueOnce({ metrics: {}, quantityTruncated: false })
    .mockReturnValueOnce(pending);
  const hook = await renderHook(() => useOverviewMetrics());
  await waitFor(() => expect(hook.result.current.state).toBe('ready'));
  await act(async () => hook.result.current.retry());
  await waitFor(() => expect(loadOverviewMetrics).toHaveBeenCalledTimes(2));
  await act(async () => hook.result.current.save(['steps', 'sleep']));
  await act(async () => finish({ metrics: {}, quantityTruncated: false }));
  expect(hook.result.current.selection).toEqual(['steps', 'sleep']);
});

test('withdraws the compatibility chart when refresh fails without a protected owner proof', async () => {
  const metric: OverviewMetricProjection = {
    metric: 'steps',
    unit: 'count',
    source: 'Synthetic Watch App',
    measuredAt: '2026-10-14T10:00:00Z',
    timeZone: 'Asia/Seoul',
    latest: { date: '2026-10-14', value: 500 },
    days: [{ date: '2026-10-14', value: 500, partial: false }],
    comparison: null,
  };
  let fail!: (error: Error) => void;
  const pending = new Promise<Awaited<ReturnType<typeof loadOverviewMetrics>>>(
    (_resolve, reject) => {
      fail = reject;
    },
  );
  jest
    .mocked(loadOverviewMetrics)
    .mockResolvedValueOnce({
      metrics: { steps: metric },
      quantityTruncated: false,
    })
    .mockReturnValueOnce(pending);

  const hook = await renderHook(() => useOverviewMetrics());
  await waitFor(() => expect(hook.result.current.state).toBe('ready'));
  expect(hook.result.current.metrics.steps).toEqual(metric);

  await act(async () => hook.result.current.retry());
  await waitFor(() => expect(hook.result.current.state).toBe('refreshing'));
  expect(hook.result.current.metrics.steps).toEqual(metric);

  await act(async () => fail(new Error('storage unavailable')));
  await waitFor(() => expect(hook.result.current.state).toBe('failed'));
  expect(hook.result.current.metrics).toEqual({});
});

test('reports a first-read failure without treating it as an empty snapshot', async () => {
  jest
    .mocked(loadOverviewMetrics)
    .mockRejectedValueOnce(new Error('storage unavailable'));

  const hook = await renderHook(() => useOverviewMetrics());
  await waitFor(() => expect(hook.result.current.state).toBe('failed'));
  expect(hook.result.current.metrics).toEqual({});
});

test('recovers from a discarded snapshot with a fresh read on foreground return', async () => {
  jest.useFakeTimers();
  const read = jest
    .mocked(readIsolatedOverview)
    .mockResolvedValueOnce('unavailable')
    .mockResolvedValueOnce('discarded')
    .mockResolvedValueOnce('unavailable')
    .mockImplementationOnce(async (_now, _signal, publish) => {
      publish({
        selection: ['steps'],
        chart: { metrics: {}, quantityTruncated: false },
      });
      return 'published';
    });
  const legacy = jest.mocked(loadOverviewMetrics);
  const hook = await renderHook(() => useOverviewMetrics());
  await elapse(0);
  expect(hook.result.current.state).toBe('ready');
  legacy.mockClear();
  await act(async () => hook.result.current.retry());
  await elapse(0);
  expect(read).toHaveBeenCalledTimes(2);
  // Change only the phase that the due recovery checks. No event is sent, so
  // the read must be held back by the recovery itself.
  AppState.currentState = 'background';
  await elapse(1_000);
  expect(read).toHaveBeenCalledTimes(2);
  await act(async () => app.move('active'));
  await elapse(0);
  expect(read).toHaveBeenCalledTimes(3);
  await elapse(300);
  expect(hook.result.current.state).toBe('ready');
  expect(read).toHaveBeenCalledTimes(4);
  expect(legacy).not.toHaveBeenCalled();
  expect(hook.result.current.selection).toEqual(['steps']);
});

test('bounds repeated rejections and does not use shared storage after losing a witness', async () => {
  jest.useFakeTimers();
  const read = jest
    .mocked(readIsolatedOverview)
    .mockResolvedValueOnce('discarded')
    .mockResolvedValueOnce('unavailable')
    .mockResolvedValue('discarded');
  const hook = await renderHook(() => useOverviewMetrics());
  await elapse(0);
  expect(read).toHaveBeenCalledTimes(1);
  await elapse(100);
  expect(read).toHaveBeenCalledTimes(2);
  await elapse(300);
  expect(hook.result.current.state).toBe('failed');
  expect(hook.result.current.metrics).toEqual({});
  // No later read may follow the last allowed one.
  await elapse(10_000);
  expect(read).toHaveBeenCalledTimes(3);
  expect(loadOverviewMetrics).not.toHaveBeenCalled();
});

test('cancels a queued recovery when the tab loses focus', async () => {
  jest.useFakeTimers();
  const read = jest
    .mocked(readIsolatedOverview)
    .mockResolvedValueOnce('discarded');
  const hook = await renderHook(() => useOverviewMetrics());
  await elapse(0);
  expect(read).toHaveBeenCalledTimes(1);
  mockFocused = false;
  await hook.rerender(undefined);
  await elapse(0);
  // A retired owner also rejects a late read. Check that no timer remains, so
  // that a recovery that is only ignored does not pass as a cancelled one.
  expect(jest.getTimerCount()).toBe(0);
  await elapse(1_000);
  expect(read).toHaveBeenCalledTimes(1);
  expect(read.mock.calls[0]?.[1].aborted).toBe(true);
});
