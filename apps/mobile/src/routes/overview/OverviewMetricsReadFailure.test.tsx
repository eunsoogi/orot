import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { StartupOverviewViewReceipts } from '../../appEntry/StartupOverviewViewReceipts';
import { t } from '../../i18n';
import { OverviewMetrics } from './OverviewMetrics';
import { overviewLoadingTiming } from './useOverviewLoadingDisplay';
import { useOverviewMetrics } from './useOverviewMetrics';
import type { OverviewMetricProjection } from './metricProjection';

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

const dates = (first: number) =>
  Array.from(
    { length: 7 },
    (_, offset) => `2026-10-${String(first + offset).padStart(2, '0')}`,
  );
const steps: OverviewMetricProjection = {
  metric: 'steps',
  unit: 'count',
  source: 'Synthetic Watch App',
  measuredAt: '2026-10-14T10:00:00Z',
  timeZone: 'Asia/Seoul',
  latest: { date: '2026-10-14', value: 500 },
  days: [],
  comparison: {
    previous: 1000,
    recent: 1234,
    previousCoverage: 7,
    recentCoverage: 7,
    previousDates: dates(1),
    recentDates: dates(8),
  },
};

function read(
  state: 'loading' | 'failed' | 'ready',
  retry: () => void = jest.fn(),
) {
  return {
    selection: ['steps', 'sleep', 'heartRate'] as const,
    metrics: state === 'ready' ? { steps } : {},
    // A settled read also settles the workout row, which has its own time-out.
    ...(state === 'ready'
      ? {
          heart: {
            workout: { status: 'emptyVisible' as const },
            retire: jest.fn(),
          },
        }
      : {}),
    quantityTruncated: false,
    state,
    retry,
    save: jest.fn(),
  };
}

const section = () => screen.getByTestId('overview-health-overview-section');
const recentStatus = () => screen.getByTestId('overview-recent-changes-status');
const reload = 'overview-metric-load-retry';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test('an immediate comparison failure shows the Recent Changes error at once', async () => {
  mocked.mockReturnValue(read('failed'));
  await render(<OverviewMetrics />);
  expect(recentStatus()).toHaveTextContent(t('overview.recentChangesError'));
  // VoiceOver hears the failure once: the section alert, not Recent Changes.
  expect(screen.getAllByRole('alert')).toHaveLength(1);
  expect(within(section()).getAllByRole('alert')).toHaveLength(1);
  expect(screen.getByTestId('overview-metric-load-error')).toHaveTextContent(
    t('overview.metricError'),
  );
  expect(screen.getByTestId(reload)).toBeEnabled();
});

test('a section read open past the time-out shows one alert and a working re-read', async () => {
  const retry = jest.fn();
  mocked.mockReturnValue(read('loading', retry));
  const view = await render(<OverviewMetrics />);
  // Literal milliseconds pin the 10 s time-out instead of restating it.
  await act(async () => jest.advanceTimersByTime(9_999));
  expect(within(section()).queryAllByRole('alert')).toHaveLength(0);
  expect(screen.queryByTestId(reload)).toBeNull();

  await act(async () => jest.advanceTimersByTime(1));
  expect(within(section()).getAllByRole('alert')).toHaveLength(1);
  expect(screen.getAllByRole('alert')).toHaveLength(1);
  expect(recentStatus()).toHaveTextContent(t('overview.recentChangesError'));
  expect(screen.getByTestId('overview-metric-load-error')).toHaveTextContent(
    t('overview.metricError'),
  );
  // The metric cards stay quiet; the section announces the failure once.
  expect(
    screen.getByTestId('overview-metric-status-sleep-message'),
  ).toHaveTextContent(t('chart.state.error'));
  // The heart panel shows the time-out as a failure, not as loading.
  const heart = within(screen.getByTestId('overview-heart-panel'));
  expect(
    heart.queryByTestId('overview-widget-skeleton-heartRate', {
      includeHiddenElements: true,
    }),
  ).toBeNull();
  expect(heart.queryAllByLabelText(t('healthRecords.loading'))).toHaveLength(0);
  // One quiet failure line for the panel, not one per row.
  expect(heart.getAllByText(t('chart.state.error'))).toHaveLength(1);
  expect(heart.queryByText(t('overview.metricError'))).toBeNull();

  await fireEvent.press(screen.getByTestId(reload));
  expect(retry).toHaveBeenCalledTimes(1);
  // The explicit re-read restarts the shared timing for the section and cards.
  expect(within(section()).queryAllByRole('alert')).toHaveLength(0);
  expect(screen.queryByTestId(reload)).toBeNull();
  await act(async () => jest.advanceTimersByTime(overviewLoadingTiming.delay));
  expect(
    screen.getByTestId('overview-metric-status-sleep-message'),
  ).toHaveTextContent(t('overview.metricLoading'));

  mocked.mockReturnValue(read('ready', retry));
  await act(async () => view.rerender(<OverviewMetrics />));
  await act(async () =>
    jest.advanceTimersByTime(overviewLoadingTiming.minimum),
  );
  expect(within(section()).queryAllByRole('alert')).toHaveLength(0);
  expect(screen.queryByTestId('overview-metric-load-error')).toBeNull();
  expect(screen.queryByTestId(reload)).toBeNull();
  expect(screen.getByTestId('overview-recent-change-steps')).toBeVisible();
});

test('a section read that settles before the time-out shows no failure', async () => {
  mocked.mockReturnValue(read('loading'));
  const view = await render(<OverviewMetrics />);
  await act(async () => jest.advanceTimersByTime(overviewLoadingTiming.delay));
  expect(within(section()).queryAllByRole('alert')).toHaveLength(0);
  mocked.mockReturnValue(read('ready'));
  await act(async () => view.rerender(<OverviewMetrics />));
  await act(async () =>
    jest.advanceTimersByTime(overviewLoadingTiming.timeout),
  );
  expect(within(section()).queryAllByRole('alert')).toHaveLength(0);
  expect(screen.queryByTestId(reload)).toBeNull();
});

test('a re-read after the time-out restarts the Recent Changes timing', async () => {
  mocked.mockReturnValue(read('loading'));
  await render(<OverviewMetrics />);
  await act(async () => jest.advanceTimersByTime(10_000));
  expect(recentStatus()).toHaveTextContent(t('overview.recentChangesError'));

  await fireEvent.press(screen.getByTestId(reload));
  await act(async () => jest.advanceTimersByTime(9_999));
  expect(recentStatus()).not.toHaveTextContent(
    t('overview.recentChangesError'),
  );
  await act(async () => jest.advanceTimersByTime(1));
  expect(recentStatus()).toHaveTextContent(t('overview.recentChangesError'));
});

test('a display-only time-out records no workout heart receipt', async () => {
  const record = jest.fn(() => () => undefined);
  const sink = { record, selection: () => () => undefined };
  mocked.mockReturnValue(read('loading'));
  await render(
    <StartupOverviewViewReceipts.Provider value={sink}>
      <OverviewMetrics />
    </StartupOverviewViewReceipts.Provider>,
  );
  await act(async () => jest.advanceTimersByTime(10_000));
  // The heart panel shows the failure, but its receipt keeps the open read.
  expect(screen.getByTestId('overview-metric-load-error')).toBeVisible();
  expect(record).not.toHaveBeenCalledWith('workoutHeart', 'unavailable');
  expect(record).not.toHaveBeenCalledWith('ordinary', 'unavailable');
});
