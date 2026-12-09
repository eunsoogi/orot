import { act, render, screen } from '@testing-library/react-native';
import { OverviewMetrics } from './OverviewMetrics';
import { overviewLoadingTiming } from './useOverviewLoadingDisplay';
import { useOverviewMetrics } from './useOverviewMetrics';

jest.mock('./useOverviewMetrics');
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => false,
}));
jest.mock('react-native-chart-kit/v2', () => ({
  ChartKitProvider: ({ children }: { children: React.ReactNode }) => children,
  LineChart: () => null,
  BarChart: () => null,
}));
const mocked = jest.mocked(useOverviewMetrics);

type State = 'ready' | 'refreshing';
function read(state: State, retry: () => void) {
  // No workout result yet: the heart panel's workout row times out on its own.
  return {
    selection: ['steps', 'sleep', 'heartRate'] as const,
    metrics: {},
    quantityTruncated: false,
    state,
    retry,
    save: jest.fn(),
  };
}

const workoutRetry = 'overview-metric-workoutHeartRate-retry';
const timeout = overviewLoadingTiming.timeout;
const advance = (ms: number) => act(async () => jest.advanceTimersByTime(ms));

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

/** The workout row's re-read handler as the button holds it now. Calling it
 * later models a tap that the app delivers after the next render. */
function heldPress(): () => void {
  type Fiber = {
    memoizedProps?: { onPress?: unknown } | null;
    return?: Fiber | null;
  };
  let fiber = (
    screen.getByTestId(workoutRetry) as unknown as { unstable_fiber?: Fiber }
  ).unstable_fiber;
  while (fiber && typeof fiber.memoizedProps?.onPress !== 'function') {
    fiber = fiber.return ?? undefined;
  }
  if (!fiber) throw new Error('the workout re-read has no press handler');
  return fiber.memoizedProps!.onPress as () => void;
}

async function show(
  view: { rerender: (element: React.ReactElement) => unknown },
  state: State,
  retry: () => void,
) {
  mocked.mockReturnValue(read(state, retry));
  await act(async () => view.rerender(<OverviewMetrics />));
}

test('the workout re-read starts one section read per burst until that read settles', async () => {
  const retry = jest.fn();
  mocked.mockReturnValue(read('ready', retry));
  const view = await render(<OverviewMetrics />);
  await advance(timeout);
  const press = heldPress();

  // Three taps before the panel re-renders go through the shared re-read.
  await act(async () => {
    press();
    press();
    press();
  });
  expect(retry).toHaveBeenCalledTimes(1);

  // A tap that arrives while the new read is shown as a refresh is ignored.
  await show(view, 'refreshing', retry);
  await act(async () => press());
  expect(retry).toHaveBeenCalledTimes(1);

  // Once that refresh settles, the action works again.
  await show(view, 'ready', retry);
  await act(async () => press());
  expect(retry).toHaveBeenCalledTimes(2);
});

test('a refresh that never ends leaves the workout re-read usable after the time-out', async () => {
  const retry = jest.fn();
  mocked.mockReturnValue(read('ready', retry));
  const view = await render(<OverviewMetrics />);
  await advance(timeout);
  await act(async () => heldPress()());
  expect(retry).toHaveBeenCalledTimes(1);

  // The producer stays refreshing; the row times out again and offers the
  // re-read, which must start a new read each time it is shown.
  await show(view, 'refreshing', retry);
  await advance(timeout);
  await act(async () => heldPress()());
  expect(retry).toHaveBeenCalledTimes(2);
  await advance(timeout);
  await act(async () => heldPress()());
  expect(retry).toHaveBeenCalledTimes(3);
});

test('an ignored workout tap does not restart the row time-out', async () => {
  const retry = jest.fn();
  mocked.mockReturnValue(read('ready', retry));
  await render(<OverviewMetrics />);
  await advance(timeout);
  const press = heldPress();
  await act(async () => press());

  // Halfway through the new read, a late tap through the old handler is
  // ignored, so the row still times out at the original 10 s, not later.
  await advance(timeout / 2);
  await act(async () => press());
  await advance(timeout / 2 - 1);
  expect(screen.queryByTestId(workoutRetry)).toBeNull();
  await advance(1);
  expect(screen.getByTestId(workoutRetry)).toBeTruthy();
  expect(retry).toHaveBeenCalledTimes(1);
});
