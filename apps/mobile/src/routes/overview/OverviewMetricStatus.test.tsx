import { act, render, screen, within } from '@testing-library/react-native';
import { ChartPlot } from '../../ui/charts';
import {
  OverviewMetricCard,
  OverviewMetricStatusCard,
} from './OverviewMetricCard';
import { overviewLoadingTiming } from './useOverviewLoadingDisplay';
import { OverviewHeartPanel } from './OverviewHeartPanel';
import { projectOverviewBloodPressure } from './overviewBloodPressure';
import {
  bloodPressureReport,
  syntheticPressure as pressure,
} from './overviewBloodPressureFixture';
import type { OverviewMetricProjection } from './metricProjection';

jest.mock('../../ui/charts', () => ({
  ChartPlot: jest.fn(() => null),
}));
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => false,
}));
const chartPlot = jest.mocked(ChartPlot);
beforeEach(() => chartPlot.mockClear());

const windowEmpty = '최근 7일에는 기록이 없어요.';

/** The latest value is 10 days old: inside the 14-day read window but
 * outside the 7-day chart, so every chart day is missing. */
function olderOnly(
  metric: 'bodyMass' | 'steps' | 'workouts',
  unit: string,
  value: number,
): OverviewMetricProjection {
  return {
    metric,
    unit,
    source: 'Synthetic Watch App',
    measuredAt: '2026-10-04T10:00:00Z',
    timeZone: 'Asia/Seoul',
    latest: { date: '2026-10-04', value },
    days: Array.from({ length: 7 }, (_, index) => ({
      date: `2026-10-${String(8 + index).padStart(2, '0')}`,
      value: null,
      partial: index === 6,
    })),
    comparison: null,
  };
}

test.each([
  ['bodyMass', olderOnly('bodyMass', 'kg', 70.2), /70\.2\s*kg/u],
  ['steps', olderOnly('steps', 'count', 4210), /4,210\s*걸음/u],
  ['workouts', olderOnly('workouts', 'min', 35), /35\s*분/u],
] as const)(
  'records only 8-14 days old keep the %s value and show one window line',
  async (_, metric, value) => {
    await render(<OverviewMetricCard metric={metric} width={320} />);

    const card = screen.getByTestId(`overview-metric-${metric.metric}`);
    expect(card).toHaveTextContent(value);
    expect(within(card).getAllByText(windowEmpty)).toHaveLength(1);
    expect(chartPlot).not.toHaveBeenCalled();
    expect(screen.queryByText('표시할 기록이 없어요.')).toBeNull();
  },
);

test('blood pressure measured 11 days ago keeps the pair without a chart', async () => {
  const metric = projectOverviewBloodPressure(
    bloodPressureReport,
    pressure('2026-12-04T08:00:00Z', 128, 82),
  ).projection!;

  await render(<OverviewMetricCard metric={metric} width={320} />);

  expect(screen.getByTestId('overview-blood-pressure-pair')).toHaveTextContent(
    '128⁠/⁠82',
  );
  expect(screen.getAllByText(windowEmpty)).toHaveLength(1);
  expect(chartPlot).not.toHaveBeenCalled();
});

test('a chart with one recorded day still renders the chart', async () => {
  const metric = olderOnly('steps', 'count', 4210);
  const days = metric.days.map((day, index) =>
    index === 6 ? { ...day, value: 900 } : day,
  );

  await render(<OverviewMetricCard metric={{ ...metric, days }} width={320} />);

  expect(chartPlot).toHaveBeenCalled();
  expect(screen.queryByText(windowEmpty)).toBeNull();
});

test('four settled empty heart readings keep labeled dash-BPM placeholders', async () => {
  await render(
    <OverviewHeartPanel
      width={320}
      metrics={{}}
      state="ready"
      workout={{ status: 'emptyVisible' }}
    />,
  );

  const panel = within(screen.getByTestId('overview-heart-panel'));
  expect(panel.getByTestId('overview-heart-empty-readings')).toBeTruthy();
  expect(panel.getAllByText('– BPM')).toHaveLength(4);
  expect(panel.getAllByLabelText(/기록이 없어요\./u)).toHaveLength(4);
  expect(panel.queryByText('120 BPM')).toBeNull();
  expect(panel.queryByText('최근 심박수 기록이 없어요.')).toBeNull();
  expect(panel.queryByTestId('overview-heart-subrows')).toBeNull();
});

test('one heart value keeps all four rows', async () => {
  const resting: OverviewMetricProjection = {
    ...olderOnly('steps', 'count/min', 58),
    metric: 'restingHeartRate',
  };

  await render(
    <OverviewHeartPanel
      width={320}
      metrics={{ restingHeartRate: resting }}
      state="ready"
      workout={{ status: 'emptyVisible' }}
    />,
  );

  const panel = within(screen.getByTestId('overview-heart-panel'));
  expect(panel.getByTestId('overview-heart-subrows')).toBeTruthy();
  expect(panel.getAllByText('– BPM')).toHaveLength(3);
  expect(panel.getAllByLabelText(/기록이 없어요\./u)).toHaveLength(3);
  expect(panel.getByText('58 BPM')).toBeTruthy();
  expect(panel.queryByText('최근 심박수 기록이 없어요.')).toBeNull();
});

test('a heart panel still waiting on the workout read does not collapse', async () => {
  await render(<OverviewHeartPanel width={320} metrics={{}} state="ready" />);

  expect(screen.queryByText('최근 심박수 기록이 없어요.')).toBeNull();
  expect(screen.getByTestId('overview-heart-subrows')).toBeTruthy();
});

test('a loading metric card uses the shared line and names its metric', async () => {
  jest.useFakeTimers();
  try {
    await render(
      <OverviewMetricStatusCard
        metric="sleep"
        width={320}
        state="loading"
        message="unused"
      />,
    );
    expect(
      screen.queryByTestId('overview-widget-skeleton-sleep', {
        includeHiddenElements: true,
      }),
    ).toBeNull();
    await act(async () => {
      jest.advanceTimersByTime(overviewLoadingTiming.delay);
    });
    const line = screen.getByTestId('overview-metric-status-sleep-message');
    expect(line).toHaveTextContent('최근 기록을 확인하고 있어요.');
    expect(line).toHaveProp(
      'accessibilityLabel',
      '수면 최근 기록을 확인하고 있어요.',
    );
    await act(async () => {
      jest.advanceTimersByTime(overviewLoadingTiming.timeout);
    });
    // The section announces a failed read once; the card line stays quiet.
    expect(screen.getByText('기록을 불러오지 못했어요.')).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});
