import { fireEvent, render, screen } from '@testing-library/react-native';
import { Dimensions, processColor } from 'react-native';
import { appColorPalettes, appColors } from '../../../layout/appColors';
import { ChartPlot } from '../ChartPlot';
import type { ChartData, ChartPoint } from '../types';

jest.mock('react-native-chart-kit/v2', () => {
  const { View } = require('react-native');
  return {
    ChartKitProvider: ({ children }: { children: React.ReactNode }) => children,
    LineChart: (props: object) => <View {...props} testID="line-renderer" />,
    BarChart: (props: object) => <View {...props} testID="bar-renderer" />,
  };
});

const { danger, primaryText, secondary } = appColorPalettes.light;
// react-native-svg stores colours in processed form.
const svg = (hex: string) => ({ payload: processColor(hex), type: 0 });

beforeEach(() => {
  Dimensions.set({
    window: { width: 390, height: 844, scale: 3, fontScale: 1 },
  });
});

// Synthetic values. Day 1 has two pairs, day 2 none, day 3 one.
function day(
  x: string,
  mean: number | null,
  minimum = mean,
  maximum = mean,
  samples = 1,
): ChartPoint {
  return mean === null
    ? { x, value: null, source: 'synthetic' }
    : {
        x,
        value: mean,
        source: 'synthetic',
        range: { minimum: minimum!, maximum: maximum!, samples },
      };
}
function rangeData(high: number, low: number): ChartData {
  return {
    metric: 'bloodPressure',
    coverage: { requested: 'week', displayed: 'partial', status: 'partial' },
    series: [
      {
        id: 'systolic',
        label: '수축기',
        unit: 'mmHg',
        style: 'primary',
        points: [
          day('2026-12-10', 125, 120, 130, 2),
          day('2026-12-11', null),
          day('2026-12-12', high),
        ],
      },
      {
        id: 'diastolic',
        label: '이완기',
        unit: 'mmHg',
        style: 'secondary',
        points: [
          day('2026-12-10', 85, 80, 90, 2),
          day('2026-12-11', null),
          day('2026-12-12', low),
        ],
      },
    ],
  };
}
const overview = (data: ChartData) => (
  <ChartPlot
    data={data}
    width={320}
    height={176}
    kind="range"
    title="최근 날짜별 기록"
    compact
    hideDetails
    barTooltip
    legendLabelsOnly
    testID="pressure"
  />
);

test('Records keeps solid and dashed lines in neutral colours, never danger', async () => {
  const records: ChartData = {
    ...rangeData(128, 82),
    series: rangeData(128, 82).series.map(series => ({
      ...series,
      points: series.points.map(({ range: _range, ...point }) => ({
        ...point,
        x: `${point.x}T08:00:00.000Z`,
      })),
    })),
  };
  await render(
    <ChartPlot
      data={records}
      width={320}
      height={200}
      kind="line"
      title="혈압"
    />,
  );
  const series = screen.getByTestId('line-renderer', {
    includeHiddenElements: true,
  }).props.series as { color: string; strokeDasharray?: number[] }[];
  const colors = series.map(item => item.color);
  expect(colors).not.toContain(danger);
  expect(colors).toContain(primaryText);
  expect(colors).toContain(secondary);
  expect(
    series.find(item => item.color === secondary)?.strokeDasharray,
  ).toEqual([5, 3]);
});

test('Home draws systolic filled and diastolic hollow, with shape legend', async () => {
  await render(overview(rangeData(128, 82)));
  const hidden = { includeHiddenElements: true };
  expect(screen.getByText('● 수축기')).toHaveStyle({
    color: appColors.primaryText,
    fontSize: 12,
    fontWeight: '600',
  });
  expect(screen.getByText('◇ 이완기')).toHaveStyle({
    color: appColors.secondary,
    fontSize: 12,
    fontWeight: '600',
  });
  expect(screen.getByTestId('chart-range-span', hidden).props.stroke).toEqual(
    svg(primaryText),
  );
  expect(screen.getByTestId('chart-range-single', hidden).props.fill).toEqual(
    svg(primaryText),
  );
  expect(
    screen.getByTestId('chart-range-span-outline', hidden).props.stroke,
  ).toEqual(svg(secondary));
  expect(screen.getByTestId('chart-range-mean-tick', hidden)).toBeTruthy();
  const diamond = screen.getByTestId('chart-range-single-outline', hidden);
  expect(diamond.props.stroke).toEqual(svg(secondary));
  // The hollow mark is filled with the card surface, not the page background.
  expect(diamond.props.fill).toEqual(svg(appColorPalettes.light.surface));
  expect(
    screen.queryAllByTestId('chart-range-horizontal-guide', hidden),
  ).toHaveLength(2);
});

test('selects and reads one day at a time with both components', async () => {
  await render(overview(rangeData(128, 82)));
  const plot = screen.getByTestId('pressure-plot');
  expect(plot.props.accessibilityLabel).toContain(
    '12월 10일 · 수축기 평균 125 (120–130) · 이완기 평균 85 (80–90) mmHg · 측정 2회',
  );
  expect(plot.props.accessibilityLabel).toContain('12월 11일 · 기록 없음');
  const labels = [];
  for (let step = 0; step < 4; step += 1) {
    await fireEvent(
      screen.getByTestId('pressure-plot'),
      'accessibilityAction',
      {
        nativeEvent: { actionName: 'increment' },
      },
    );
    labels.push(screen.getByTestId('pressure-plot').props.accessibilityLabel);
  }
  expect(labels).toEqual([
    '12월 10일 · 수축기 평균 125 (120–130) · 이완기 평균 85 (80–90) mmHg · 측정 2회',
    '12월 11일 · 기록 없음',
    '12월 12일 · 수축기 평균 128 · 이완기 평균 82 mmHg · 측정 1회',
    '12월 12일 · 수축기 평균 128 · 이완기 평균 82 mmHg · 측정 1회',
  ]);
});

test('the chart looks the same for any value apart from its numbers (AC-H1)', async () => {
  const shapes = [];
  for (const [high, low] of [
    [100, 60],
    [190, 125],
  ] as const) {
    const view = await render(overview(rangeData(high, low)));
    shapes.push(
      JSON.stringify(view.toJSON())
        .replace(/"#[0-9a-f]{6,8}"/giu, match => match.toLowerCase())
        .replace(/-?\d+(\.\d+)?/gu, '#'),
    );
    expect(JSON.stringify(view.toJSON())).not.toContain(
      `"payload":${String(processColor(danger))}`,
    );
    expect(JSON.stringify(view.toJSON())).toContain(
      `"payload":${String(processColor(primaryText))}`,
    );
    await view.unmount();
  }
  expect(shapes[0]).toBe(shapes[1]);
});

test('Overview joins measured days for both components and never selects a gap', async () => {
  const data = rangeData(128, 82);
  await render(
    overview({
      ...data,
      presentation: 'paired-blood-pressure-overview',
      series: data.series.map((series, index) => ({
        ...series,
        points: [
          day('2026-12-09', index === 0 ? 124 : 84),
          ...series.points,
          day('2026-12-13', index === 0 ? 125 : 81),
        ],
      })),
    }),
  );

  const hidden = { includeHiddenElements: true };
  const getLines = (id: string) =>
    screen.getAllByTestId(`chart-daily-range-trend-${id}`, hidden);
  const systolic = getLines('systolic');
  const diastolic = getLines('diastolic');
  for (const lines of [systolic, diastolic]) {
    expect(
      lines.map(line => line.props.strokeDasharray?.map(Number) ?? []),
    ).toEqual([[], [4, 4], []]);
  }
  expect(systolic.map(line => line.props.x1)).toEqual(
    diastolic.map(line => line.props.x1),
  );
  expect(systolic.map(line => line.props.x2)).toEqual(
    diastolic.map(line => line.props.x2),
  );
  expect(screen.getAllByTestId('chart-range-bucket', hidden)).toHaveLength(8);
  expect(
    screen.getAllByTestId('chart-daily-range-min-max', hidden),
  ).toHaveLength(2);
  expect(screen.getByText('■ 이완기')).toBeTruthy();

  const plot = () => screen.getByTestId('pressure-plot');
  expect(plot().props.accessibilityLabel).toContain('12월 11일 · 기록 없음');
  const labels = [];
  for (let index = 0; index < 4; index += 1) {
    await fireEvent(plot(), 'accessibilityAction', {
      nativeEvent: { actionName: 'increment' },
    });
    labels.push(plot().props.accessibilityLabel);
  }
  expect(labels[0]).toContain('12월 9일');
  expect(labels[1]).toContain(
    '12월 10일 · 수축기 평균 125 (120–130) · 이완기 평균 85 (80–90) mmHg · 측정 2회',
  );
  expect(labels[2]).toContain('12월 12일');
  expect(labels[3]).toContain('12월 13일');
});
