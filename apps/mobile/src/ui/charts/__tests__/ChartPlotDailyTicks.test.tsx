import {
  emitNativePlotSelection,
  nativeHealthPlot,
  nativePlotModel,
} from '../testSupport/nativeHealthPlotFixture';
import { formatChartValue, formatWorkoutChartAxis } from '../format';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ChartPlot } from '../ChartPlot';
import { lineSegments } from '../model';
import type { ChartData } from '../types';

const data: ChartData = {
  metric: 'steps',
  coverage: { requested: 'week', displayed: 'two days', status: 'ready' },
  series: [
    {
      id: 'steps',
      style: 'primary',
      label: '일별 집계',
      unit: 'count',
      points: [
        { x: '2026-10-08', value: 1, source: '건강 기록' },
        { x: '2026-10-09', value: 2, source: '건강 기록' },
      ],
    },
  ],
};

afterEach(() => jest.restoreAllMocks());

test('passes compact daily ticks while keeping full dates in keys and values', async () => {
  jest
    .spyOn(require('react-native'), 'useWindowDimensions')
    .mockReturnValue({ width: 390, height: 800, scale: 3, fontScale: 1 });

  await render(
    <ChartPlot
      data={data}
      width={320}
      height={112}
      title="걸음"
      kind="bar"
      testID="daily-chart"
    />,
  );

  const model = nativePlotModel(nativeHealthPlot('bar'));
  expect(model.rows.map(row => row.sourceX)).toEqual([
    '2026-10-08',
    '2026-10-09',
  ]);
  expect(model.xTicks.map(tick => tick.label)).toEqual(['10/08', '10/09']);
  const selected = screen.getByTestId('daily-chart-selected-point');
  expect(selected.props.accessibilityLabel).toContain('2026-10-09');
  expect(selected.props.accessibilityLabel).toContain('2걸음');
  expect(selected.props.accessibilityLabel).not.toContain('2026-10-08');
  await fireEvent.press(
    screen.getByTestId('daily-chart-selected-point-previous'),
  );
  const previous = screen.getByTestId('daily-chart-selected-point');
  expect(previous.props.accessibilityLabel).toContain('2026-10-08');
  expect(previous.props.accessibilityLabel).toContain('1걸음');
});

test.each([
  ['steps', 'count', '걸음', '1걸음', '2걸음'],
  ['bodyMass', 'kg', '체중', '1 kg', '2 kg'],
] as const)(
  '%s daily lines bridge only real endpoints and keep missing rows unselectable',
  async (metric, unit, title, firstLabel, lastLabel) => {
    const [first, last] = data.series[0]!.points;
    const partial: ChartData = {
      ...data,
      metric,
      series: [
        {
          ...data.series[0]!,
          id: metric,
          unit,
          points: [
            first!,
            { x: '2026-10-09', value: null, source: '건강 기록' },
            { ...last!, x: '2026-10-10' },
          ],
        },
      ],
    };
    await render(
      <ChartPlot
        data={partial}
        width={320}
        height={112}
        title={title}
        kind="line"
        lineAxis="day"
        hideDetails
        barTooltip
        testID="daily-line"
      />,
    );
    const plot = screen.getByTestId('daily-line-plot');
    const chart = nativeHealthPlot('line');
    const model = nativePlotModel(chart);
    expect(model.gridColor).toBeTruthy();
    expect(model.lines).toMatchObject([
      { id: 'segment_0', bridge: false, dash: [] },
      { id: 'segment_1', bridge: true, dash: [4, 4], opacity: 0.6 },
      { id: 'segment_2', bridge: false, dash: [] },
    ]);
    expect(model.lines.map(line => line.points)).toEqual([
      [{ x: Date.parse('2026-10-08'), y: 1 }],
      [
        { x: Date.parse('2026-10-08'), y: 1 },
        { x: Date.parse('2026-10-10'), y: 2 },
      ],
      [{ x: Date.parse('2026-10-10'), y: 2 }],
    ]);
    const rows = model.rows;
    expect(rows).toEqual([
      {
        x: Date.parse('2026-10-08'),
        sourceX: '2026-10-08',
        measured: [{ seriesId: metric, y: 1 }],
      },
      { x: Date.parse('2026-10-09'), sourceX: '2026-10-09', measured: [] },
      {
        x: Date.parse('2026-10-10'),
        sourceX: '2026-10-10',
        measured: [{ seriesId: metric, y: 2 }],
      },
    ]);
    expect(model.xTicks[1]!.label).toBe('10/09');
    await fireEvent(plot, 'accessibilityAction', {
      nativeEvent: { actionName: 'increment' },
    });
    expect(plot.props.accessibilityLabel).toContain(firstLabel);
    await fireEvent(plot, 'accessibilityAction', {
      nativeEvent: { actionName: 'increment' },
    });
    expect(plot.props.accessibilityLabel).toContain(lastLabel);
    expect(plot.props.accessibilityLabel).not.toContain('2026-10-09');
    // Native gap contacts do not emit selection (native ChartProxy proof);
    // explicit native deselection still clears the previous selected readout.
    await act(() => emitNativePlotSelection(chart, null));
    expect(plot.props.accessibilityLabel).toContain('측정되지 않음');
    expect(plot.props.accessibilityValue).toBeUndefined();
    await act(() =>
      emitNativePlotSelection(chart, {
        x: rows[2]!.sourceX,
        seriesId: metric,
        position: { x: 210, y: 16 },
      }),
    );
    expect(plot.props.accessibilityLabel).toContain('2026-10-10');
    expect(plot.props.accessibilityLabel).toContain(lastLabel);
  },
);

test('daily sparse observations bridge implicit missing calendar days without creating rows', () => {
  const series = data.series[0]!;
  const points = [series.points[0]!, { ...series.points[1]!, x: '2026-10-12' }];
  const daily = lineSegments(
    { ...data, series: [{ ...series, points }] },
    'day',
  );
  expect(daily.rows).toHaveLength(2);
  expect(daily.segments.filter(item => item.bridge)).toEqual([
    { id: 'segment_1', seriesId: 'steps', bridge: true },
  ]);
  const instants = lineSegments(
    { ...data, series: [{ ...series, points }] },
    'time',
  );
  expect(instants.segments).toHaveLength(1);
  expect(instants.segments[0]?.bridge).toBeUndefined();
});

test.each([
  ['steps', 'count', 'line'],
  ['bodyMass', 'kg', 'line'],
  ['workouts', 'min', 'bar'],
] as const)(
  'the %s Overview chart stays clear and Records keeps its original appearance',
  async (metric, unit, kind) => {
    const scheme = jest.spyOn(require('react-native'), 'useColorScheme');
    scheme.mockReturnValue('dark');
    const base: ChartData = {
      ...data,
      metric,
      series: data.series.map(series => ({ ...series, unit })),
    };
    const chart = (presentation?: ChartData['presentation']) => (
      <ChartPlot
        data={{ ...base, presentation }}
        width={320}
        height={112}
        title="Chart"
        kind={kind}
        lineAxis="day"
      />
    );
    const nativeModel = () => nativePlotModel(nativeHealthPlot(kind));
    const { rerender } = await render(chart('overview-health-trend'));
    expect(nativeModel()).toMatchObject({
      background: 'transparent',
      plotBackground: 'transparent',
      pointFill: 'transparent',
    });
    if (kind === 'bar') {
      expect(nativeModel().yDesiredCount).toBe(4);
      expect(nativeModel().yFormat).toMatchObject({
        kind: 'number',
        suffix: '',
        maximumFractionDigits: 1,
      });
      expect(formatWorkoutChartAxis(60)).toBe('60');
    }
    await rerender(chart());
    expect(nativeModel()).toMatchObject({
      background: '#0f172a',
      plotBackground: '#111827',
      pointFill: '#0f172a',
    });
    scheme.mockReturnValue('light');
    await rerender(chart());
    expect(nativeModel()).toMatchObject({
      background: '#ffffff',
      plotBackground: '#ffffff',
      pointFill: '#ffffff',
    });
    if (kind === 'bar') {
      expect(nativeModel().yDesiredCount).toBeUndefined();
      expect(nativeModel().yFormat.kind).toBe('duration');
      expect(formatChartValue('workouts', 60, 'min')).not.toBe('60');
    }
  },
);
