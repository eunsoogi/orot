import { act, fireEvent, render, screen } from '@testing-library/react-native';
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

function read(state: 'loading' | 'failed', retry: () => void) {
  return {
    selection: ['steps', 'sleep', 'heartRate'] as const,
    metrics: {},
    quantityTruncated: false,
    state,
    retry,
    save: jest.fn(),
  };
}

const reload = 'overview-metric-load-retry';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

async function tapRepeatedly(times: number) {
  // One button, tapped again before the section shows the new read.
  const button = screen.getByTestId(reload);
  for (let tap = 0; tap < times; tap += 1) await fireEvent.press(button);
}

test('repeated taps on a failed section start one re-read until it settles', async () => {
  const retry = jest.fn();
  mocked.mockReturnValue(read('failed', retry));
  const view = await render(<OverviewMetrics />);

  await tapRepeatedly(3);
  expect(retry).toHaveBeenCalledTimes(1);

  // The producer shows the new read; it fails again.
  mocked.mockReturnValue(read('loading', retry));
  await act(async () => view.rerender(<OverviewMetrics />));
  expect(screen.queryByTestId(reload)).toBeNull();
  mocked.mockReturnValue(read('failed', retry));
  await act(async () => view.rerender(<OverviewMetrics />));

  // Once that read settled, the action works again, still once per burst.
  await tapRepeatedly(3);
  expect(retry).toHaveBeenCalledTimes(2);
});

test('repeated taps after the time-out start one re-read until it times out again', async () => {
  const retry = jest.fn();
  mocked.mockReturnValue(read('loading', retry));
  await render(<OverviewMetrics />);
  await act(async () =>
    jest.advanceTimersByTime(overviewLoadingTiming.timeout),
  );

  await tapRepeatedly(3);
  expect(retry).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId(reload)).toBeNull();

  await act(async () =>
    jest.advanceTimersByTime(overviewLoadingTiming.timeout),
  );
  await tapRepeatedly(3);
  expect(retry).toHaveBeenCalledTimes(2);
});

test('a re-read the producer never shows unlocks after the shared time-out', async () => {
  const retry = jest.fn();
  mocked.mockReturnValue(read('failed', retry));
  await render(<OverviewMetrics />);

  await tapRepeatedly(1);
  // The producer stays failed without showing the new read.
  await act(async () =>
    jest.advanceTimersByTime(overviewLoadingTiming.timeout - 1),
  );
  await tapRepeatedly(3);
  expect(retry).toHaveBeenCalledTimes(1);

  await act(async () => jest.advanceTimersByTime(1));
  await tapRepeatedly(3);
  expect(retry).toHaveBeenCalledTimes(2);
});
