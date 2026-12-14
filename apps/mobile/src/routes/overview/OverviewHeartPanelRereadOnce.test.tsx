import { act, render, screen } from '@testing-library/react-native';
import { OverviewMetrics } from './OverviewMetrics';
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

type State = 'failed' | 'loading' | 'ready';
function read(state: State, retry: () => void) {
  return {
    selection: ['steps', 'sleep', 'heartRate'] as const,
    metrics: {},
    quantityTruncated: false,
    state,
    retry,
    save: jest.fn(),
  };
}

const retryAction = 'overview-metric-load-retry';
// The shared 10 s time-out as a literal, so the tests do not restate it.
const timeout = 10_000;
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
    screen.getByTestId(retryAction) as unknown as { unstable_fiber?: Fiber }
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

test('the shared action starts one read per burst until that read settles', async () => {
  const retry = jest.fn();
  mocked.mockReturnValue(read('failed', retry));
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
  await show(view, 'loading', retry);
  await act(async () => press());
  expect(retry).toHaveBeenCalledTimes(1);

  // Once that refresh settles, the action works again.
  await show(view, 'ready', retry);
  await act(async () => press());
  expect(retry).toHaveBeenCalledTimes(2);
});

test('a read that never ends leaves the section retry usable at timeout', async () => {
  const retry = jest.fn();
  mocked.mockReturnValue(read('failed', retry));
  const view = await render(<OverviewMetrics />);
  await advance(timeout);
  await act(async () => heldPress()());
  expect(retry).toHaveBeenCalledTimes(1);

  // The producer stays loading, so the shared section timing exposes Retry.
  await show(view, 'loading', retry);
  await advance(timeout);
  await act(async () => heldPress()());
  expect(retry).toHaveBeenCalledTimes(2);
  await advance(timeout);
  await act(async () => heldPress()());
  expect(retry).toHaveBeenCalledTimes(3);
});

test('an ignored tap does not restart the shared section timeout', async () => {
  const retry = jest.fn();
  mocked.mockReturnValue(read('failed', retry));
  const view = await render(<OverviewMetrics />);
  const press = heldPress();
  await act(async () => press());
  await show(view, 'loading', retry);
  await advance(timeout / 2);
  await act(async () => press());
  await advance(timeout / 2 - 1);
  expect(screen.queryByTestId(retryAction)).toBeNull();
  await advance(1);
  expect(screen.getByTestId(retryAction)).toBeTruthy();
  expect(retry).toHaveBeenCalledTimes(1);
});
