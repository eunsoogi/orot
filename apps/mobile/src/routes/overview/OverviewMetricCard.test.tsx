import { act, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { ChartPlot } from '../../ui/charts';
import {
  OverviewMetricCard,
  OverviewMetricStatusCard,
  overviewMetricTitle,
} from './OverviewMetricCard';
import { overviewMetricChartData } from './overviewMetricChart';
import type { OverviewMetricProjection } from './metricProjection';
import type { OverviewMetric } from './metricSelection';

jest.mock('../../ui/charts', () => ({
  ChartPlot: jest.fn(() => null),
}));

const chartPlot = jest.mocked(ChartPlot);

function projection(
  metric: OverviewMetric,
  value: number,
): OverviewMetricProjection {
  const unit = {
    sleep: 'min',
    heartRate: 'count/min',
    restingHeartRate: 'count/min',
    walkingHeartRate: 'count/min',
    bodyMass: 'kg',
    steps: 'count',
    workouts: 'min',
    bloodPressure: 'mmHg',
  }[metric];
  return {
    metric,
    unit,
    source: 'Synthetic Watch App',
    measuredAt: '2026-10-14T10:00:00Z',
    latest: { date: '2026-10-14', value },
    timeZone: 'Asia/Seoul',
    days: [{ date: '2026-10-14', value, partial: false }],
    comparison: null,
  };
}

beforeEach(() => chartPlot.mockClear());

test.each([
  ['bodyMass', 'kg', 70.25, 70.3],
  ['steps', 'count', 70.6, 71],
  ['workouts', 'min', 48, 48],
] as const)(
  'routes %s through the daily chart with Home display precision',
  async (
    metric: OverviewMetric,
    unit: string,
    value: number,
    displayedValue: number,
  ) => {
    await render(
      <OverviewMetricCard metric={projection(metric, value)} width={320} />,
    );

    expect(chartPlot).toHaveBeenCalledTimes(1);
    expect(chartPlot.mock.calls.at(-1)?.[0]).toMatchObject({
      data: {
        metric,
        coverage: {
          requested: '최근 7일',
          displayed: '기록 1일 / 전체 1일',
          status: 'ready',
        },
        series: [
          {
            id: metric,
            label: '일별 집계',
            unit,
            style: 'primary',
            points: [
              {
                x: '2026-10-14',
                value: displayedValue,
                source: '건강 기록',
              },
            ],
          },
        ],
      },
      height: 112,
      kind: metric === 'workouts' ? 'bar' : 'line',
      lineAxis: 'day',
      title: '최근 날짜별 기록',
    });
    expect(JSON.stringify(chartPlot.mock.calls.at(-1)?.[0].data)).not.toContain(
      'Synthetic Watch App',
    );
  },
);

test.each(['heartRate', 'restingHeartRate', 'walkingHeartRate'] as const)(
  'routes %s extrema and the unrounded mean to the range renderer',
  async kind => {
    const metric = projection(kind, 70.25);
    // Rounding the mean to Home text precision would put it above this range.
    const range = { minimum: 70.24, maximum: 70.26, samples: 2 };
    await render(
      <OverviewMetricCard
        metric={{ ...metric, days: [{ ...metric.days[0]!, range }] }}
        width={320}
      />,
    );
    expect(chartPlot).toHaveBeenCalledTimes(1);
    const props = chartPlot.mock.calls.at(-1)?.[0];
    expect(props).toMatchObject({ kind: 'range', height: 176 });
    expect(props?.data.metric).toBe('heartRate');
    expect(props?.data.coverage.status).toBe('ready');
    expect(props?.data.series[0]).toMatchObject({
      unit: 'count/min',
      points: [{ x: '2026-10-14', value: 70.25, range, source: '건강 기록' }],
    });
    expect(JSON.stringify(props?.data)).not.toContain('Synthetic Watch App');
  },
);

test('keeps zero, missing days, constant values, outliers and partial today distinct', () => {
  const metric = {
    ...projection('steps', 999999),
    days: [
      { date: '2026-10-08', value: 0, partial: false },
      { date: '2026-10-09', value: null, partial: false },
      { date: '2026-10-10', value: 5, partial: false },
      { date: '2026-10-11', value: 5, partial: false },
      { date: '2026-10-12', value: 5, partial: false },
      { date: '2026-10-13', value: 5, partial: false },
      { date: '2026-10-14', value: 999999, partial: true },
    ],
  };

  const data = overviewMetricChartData(metric);
  expect(data.coverage.status).toBe('partial');
  expect(data.coverage.displayed).toBe('기록 6일 / 전체 7일');
  expect(data.series[0]?.points.map(point => point.value)).toEqual([
    0,
    null,
    5,
    5,
    5,
    5,
    999999,
  ]);
  expect(data.series[0]?.points.at(-1)).toMatchObject({ partial: true });
  expect(metric.source).toBe('Synthetic Watch App');
  expect(data.series[0]?.points[0]?.source).toBe('건강 기록');
});

test('keeps the shared chart width tied to the measured Home card content', async () => {
  await render(
    <OverviewMetricCard metric={projection('steps', 10)} width={320} />,
  );
  const container = screen.getByTestId('overview-metric-chart-container-steps');
  await act(async () => {
    container.props.onLayout({
      nativeEvent: { layout: { x: 0, y: 0, width: 278, height: 176 } },
    });
  });

  expect(chartPlot.mock.calls.at(-1)?.[0].width).toBe(278);
});

test('keeps the metric summary and its chart as separate accessibility targets', async () => {
  await render(
    <OverviewMetricCard metric={projection('steps', 10)} width={320} />,
  );

  const card = screen.getByTestId('overview-metric-steps');
  const summary = screen.getByTestId('overview-metric-summary-steps');
  const chart = screen.getByTestId('overview-metric-chart-container-steps');

  expect(card.props.accessible).not.toBe(true);
  expect(card.props.accessibilityLabel).toBeUndefined();
  expect(summary.props.accessible).toBe(true);
  expect(summary.props.accessibilityLabel).toContain(
    overviewMetricTitle('steps'),
  );
  expect(summary.props.accessibilityLabel).toContain('2026-10-14');
  expect(summary.props.accessibilityLabel).toContain('10걸음');
  expect(card.children).toContain(summary);
  expect(card.children).toContain(chart);
  expect(StyleSheet.flatten(card.props.style).gap).toBe(6);
  expect(StyleSheet.flatten(summary.props.style).gap).toBe(6);
});

test('keeps the status line outside its title summary without a chart', async () => {
  await render(
    <OverviewMetricStatusCard
      metric="steps"
      width={320}
      state="settled"
      message="No records are available."
    />,
  );

  const card = screen.getByTestId('overview-metric-steps');
  const summary = screen.getByTestId('overview-metric-summary-steps');

  expect(card.props.accessible).not.toBe(true);
  expect(summary.props.accessible).toBe(true);
  expect(summary.props.accessibilityLabel).toBe(overviewMetricTitle('steps'));
  expect(card.children).toContain(summary);
  expect(card.children).toContain(
    screen.getByTestId('overview-metric-status-steps'),
  );
  expect(card).toHaveTextContent(/No records are available\./u);
  expect(StyleSheet.flatten(card.props.style).gap).toBe(12);
  expect(chartPlot).not.toHaveBeenCalled();
});

test('marks an all-missing chart empty without turning its slots into zero', () => {
  const metric = {
    ...projection('heartRate', 75),
    days: Array.from({ length: 7 }, (_, index) => ({
      date: '2026-10-' + String(index + 8).padStart(2, '0'),
      value: null,
      partial: index === 6,
    })),
  };

  const data = overviewMetricChartData(metric);
  expect(data.coverage.status).toBe('empty');
  expect(data.series[0]?.points.map(point => point.value)).toEqual(
    Array(7).fill(null),
  );
});

test.each(['loading', 'stale'] as const)(
  'keeps daily values available while the shared chart reports %s',
  status => {
    const metric = {
      ...projection('heartRate', 72),
      days: [
        { date: '2026-10-13', value: 70, partial: false },
        { date: '2026-10-14', value: 72, partial: false },
      ],
    };

    const data = overviewMetricChartData(metric, status);

    expect(data.coverage.status).toBe(status);
    expect(data.series[0]?.points.map(point => point.value)).toEqual([70, 72]);
  },
);

test.each([
  ['steps', '걸음'],
  ['bodyMass', 'kg'],
  ['workouts', '분'],
  ['bloodPressure', 'mmHg'],
] as const)(
  'shows a unit-bearing dash only for confirmed empty %s',
  async (metric, unit) => {
    const { rerender } = await render(
      <OverviewMetricStatusCard
        metric={metric}
        width={320}
        state="settled"
        message="No records."
        showMissingReading
      />,
    );
    expect(
      screen.getByTestId(`overview-metric-missing-${metric}`),
    ).toHaveTextContent(`- ${unit}`);
    expect(chartPlot).not.toHaveBeenCalled();

    await rerender(
      <OverviewMetricStatusCard
        metric={metric}
        width={320}
        state="error"
        message="Could not load."
      />,
    );
    expect(
      screen.queryByTestId(`overview-metric-missing-${metric}`),
    ).toBeNull();
    expect(screen.getByText('Could not load.')).toBeTruthy();
  },
);

test('keeps the older latest value when the visible chart window is empty', async () => {
  const metric = {
    ...projection('bodyMass', 71.2),
    days: [{ date: '2026-10-21', value: null, partial: false }],
  };
  await render(<OverviewMetricCard metric={metric} width={320} />);
  expect(
    screen.getByTestId('overview-metric-summary-bodyMass').props
      .accessibilityLabel,
  ).toContain('71.2 kg');
  expect(screen.getByTestId('overview-metric-status-bodyMass')).toBeTruthy();
  expect(chartPlot).not.toHaveBeenCalled();
});
