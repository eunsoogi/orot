import { mountedRangeMarks } from '../testSupport/rangeDrawing';
import { mockMeasureInWindow } from '../../../../test-support/measureInWindow';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, Dimensions } from 'react-native';
import { formatOverviewMetricValue } from '../../../routes/overview/metricFormatting';
import { overviewMetricChartData } from '../../../routes/overview/overviewMetricChart';
import type { OverviewMetricProjection } from '../../../routes/overview/metricProjection';
import { ChartPlot } from '../ChartPlot';
import { ChartPointSelection } from '../ChartPointSelection';
import { OverviewMetricCard } from '../../../routes/overview/OverviewMetricCard';
import { buildHealthChartSeries } from '../../../healthkit/healthRecordsChartModel';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { ChartTooltipHost } from '../ChartTooltipHost';
import { formatChartValue, formatRangeAxisValue } from '../format';

test('uses integer BPM axis labels without changing other axis precision', () => {
  expect(formatRangeAxisValue(125.00000000000001, true)).toBe('125 BPM');
  expect(formatRangeAxisValue(60.2, true)).toBe('60 BPM');
  expect(formatRangeAxisValue(60.2, false)).toBe('60.2');
});

const metric: OverviewMetricProjection = {
  metric: 'walkingHeartRate',
  unit: 'count/min',
  source: 'synthetic',
  measuredAt: '2035-01-04T09:00:00Z',
  timeZone: 'UTC',
  latest: { date: '2035-01-04', value: 125.00000000000001 },
  comparison: null,
  days: [
    {
      date: '2035-01-01',
      value: 66.51,
      partial: false,
      range: { minimum: 60.2, maximum: 90.3, samples: 3 },
    },
    { date: '2035-01-02', value: null, partial: false },
    {
      date: '2035-01-03',
      value: 104.5,
      partial: false,
      range: { minimum: 104.5, maximum: 104.5, samples: 2 },
    },
    {
      date: '2035-01-04',
      value: 125.00000000000001,
      partial: false,
      range: {
        minimum: 125.00000000000001,
        maximum: 125.00000000000001,
        samples: 1,
      },
    },
  ],
};

test.each(['heartRate', 'restingHeartRate', 'walkingHeartRate'] as const)(
  '%s keeps fractional data but presents whole BPM',
  kind => {
    const chart = overviewMetricChartData({ ...metric, metric: kind });
    expect(formatOverviewMetricValue(kind, 104.5, metric.unit)).toBe('104 BPM');
    expect(chart.presentation).toBe('whole-bpm-overview');
    expect(chart.series[0]?.points.map(point => point.value)).toEqual([
      66.51,
      null,
      104.5,
      125.00000000000001,
    ]);
    expect(chart.series[0]?.points[0]?.range).toEqual({
      minimum: 60.2,
      maximum: 90.3,
      samples: 3,
    });
    expect(formatChartValue('bodyMass', 68.75, 'kg')).toBe('68.75 kg');
    expect(formatChartValue('heartRate', 104.5, 'count/min')).toBe('104 BPM');
  },
);

test('range-style single values use a centered flat mark; tooltip and accessibility use the same whole value', async () => {
  const state = AppState.currentState;
  AppState.currentState = 'active';

  const measure = mockMeasureInWindow(function (
    this: { props: { testID?: string } },
    callback,
  ) {
    if (this.props.testID === 'health-host') callback(0, 0, 390, 1000);
    if (this.props.testID === 'walking-plot-anchor')
      callback(20, 220, 240, 112);
  });
  const previous = {
    window: Dimensions.get('window'),
    screen: Dimensions.get('screen'),
  };
  const size = { width: 390, height: 680, scale: 3, fontScale: 1 };
  await act(async () => Dimensions.set({ window: size, screen: size }));
  try {
    const view = await render(
      <ChartTooltipHost testID="health-host">
        <ChartPlot
          data={overviewMetricChartData(metric)}
          width={240}
          height={112}
          kind="range"
          title="걷기 평균 심박수"
          testID="walking"
          hideDetails
          barTooltip
        />
      </ChartTooltipHost>,
    );
    const renderer = { includeHiddenElements: true };
    const flat = mountedRangeMarks('flat');
    expect(flat).toHaveLength(2);
    for (const mark of flat) {
      expect(mark.high).toBe(mark.low);
      expect(mark.mean).toBe(mark.high);
      expect(mark).toMatchObject({ flatHalfWidth: 3 });
    }
    expect(mountedRangeMarks('span')).toHaveLength(1);
    expect(mountedRangeMarks('span')[0]).toEqual(
      expect.objectContaining({ mean: expect.any(Number) }),
    );
    expect(mountedRangeMarks('single')).toHaveLength(0);
    const plot = screen.getByTestId('walking-plot');
    expect(plot.props.accessibilityLabel).toMatch(
      /최저 60 BPM, 최고 90 BPM, 평균 66 BPM/,
    );
    expect(plot.props.accessibilityLabel).toContain('측정되지 않음');
    const mark = screen.getAllByTestId('chart-range-bucket', renderer)[2]!;
    await fireEvent.press(mark);
    const tooltip = screen.getByTestId('walking-plot-tooltip', renderer);
    expect(tooltip).toHaveTextContent(/측정값 125 BPM/);
    expect(tooltip).not.toHaveTextContent('125.');
    expect(plot.props.accessibilityLabel).toContain('측정값 125 BPM');
    await fireEvent.press(mark);
    expect(screen.queryByTestId('walking-plot-tooltip', renderer)).toBeNull();
    await view.unmount();
  } finally {
    measure.mockRestore();
    AppState.currentState = state;
    await act(async () => Dimensions.set(previous));
  }
});

test('Overview reads a short workout without changing chart points, measured zero or missing days', async () => {
  const short: OverviewMetricProjection = {
    ...metric,
    metric: 'workouts',
    unit: 'min',
    latest: { date: '2035-01-04', value: 0.24 },
    days: [
      { date: '2035-01-02', value: null, partial: false },
      { date: '2035-01-03', value: 0, partial: false },
      { date: '2035-01-04', value: 0.24, partial: false },
    ],
  };
  const data = overviewMetricChartData(short);
  expect(data.series[0]?.points.map(point => point.value)).toEqual([
    null,
    0,
    0.24,
  ]);
  const detail = await render(
    <OverviewMetricCard metric={short} width={240} />,
  );
  const card = screen.getByTestId('overview-metric-summary-workouts');
  expect(card).toHaveTextContent(/0\.24분/);
  expect(card.props.accessibilityLabel).toContain('0.24분');
  await detail.unmount();

  const selection = await render(
    <ChartPointSelection data={data} axis="day" testID="workout-reading" />,
  );
  const selected = () => screen.getByTestId('workout-reading');
  expect(selected()).toHaveTextContent(/0\.24분/);
  expect(selected().props.accessibilityLabel).toContain('0.24분');
  const previous = () => screen.getByTestId('workout-reading-previous');
  await fireEvent.press(previous());
  expect(selected()).toHaveTextContent(/0분/);
  expect(selected().props.accessibilityLabel).toContain('0분');
  await fireEvent.press(previous());
  expect(selected()).toHaveTextContent(/측정되지 않음/);
  expect(selected().props.accessibilityLabel).toContain('측정되지 않음');
  await selection.unmount();
});

test('Records weight selection formats its visible and spoken reading without altering the stored value', async () => {
  const exact = 63.1254311541;
  const observation = {
    ...healthObservation(
      'synthetic-weight',
      'body_mass',
      '2035-01-04T09:00:00Z',
    ),
    value: { kind: 'quantity' as const, amount: exact, unit: 'kg' },
  };
  const [series] = buildHealthChartSeries('body_mass', [observation]);
  const overview = overviewMetricChartData({
    ...metric,
    metric: 'bodyMass',
    unit: 'kg',
    latest: { date: '2035-01-04', value: exact },
    days: [{ date: '2035-01-04', value: exact, partial: false }],
  });
  expect(overview.series[0]?.points[0]?.value).toBe(63.1);
  const data = {
    ...overview,
    series: [
      {
        ...overview.series[0]!,
        points: series!.points.map(point => ({
          x: point.effectiveAt,
          value: point.amount,
          source: 'synthetic',
        })),
      },
    ],
  };
  await render(
    <ChartPointSelection data={data} axis="time" testID="weight-reading" />,
  );
  const selected = screen.getByTestId('weight-reading');
  expect(selected).toHaveTextContent(/63\.125 kg/);
  expect(selected).not.toHaveTextContent(/63\.1254311541/);
  expect(selected.props.accessibilityLabel).toContain('63.125 kg');
  expect(series?.points[0]?.amount).toBe(exact);
  expect(observation.value).toEqual({
    kind: 'quantity',
    amount: exact,
    unit: 'kg',
  });
});
