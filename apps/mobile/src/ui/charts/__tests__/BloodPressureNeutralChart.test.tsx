import {
  nativeHealthPlot,
  nativePlotModel,
} from '../testSupport/nativeHealthPlotFixture';
import {
  mountedRangeDrawings,
  mountedRangeMarks,
} from '../testSupport/rangeDrawing';
import '../../../../test-support/mocks/chartRenderers';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { processColor } from 'react-native';
import { appColorPalettes, appColors } from '../../../layout/appColors';
import { ChartPlot } from '../ChartPlot';
import { overviewPressureColors } from '../OverviewPressureLegend';
import { day, rangeData } from '../testSupport/bloodPressureRangeFixture';
import type { ChartData } from '../types';

const { danger, primaryText, secondary } = appColorPalettes.light;
// Native drawing colors use standard React Native processing.
const ink = processColor;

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
  const series = nativePlotModel(nativeHealthPlot('line')).lines;
  const colors = series.map(item => item.color);
  expect(colors).not.toContain(danger);
  expect(colors).toContain(primaryText);
  expect(colors).toContain(secondary);
  expect(series.find(item => item.color === secondary)?.dash).toEqual([5, 3]);
});

test('Home draws systolic filled and diastolic hollow, with shape legend', async () => {
  await render(overview(rangeData(128, 82)));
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
  expect(mountedRangeMarks('span')[0]?.color).toEqual(ink(primaryText));
  expect(mountedRangeMarks('single')[0]?.color).toEqual(ink(primaryText));
  const outlines = mountedRangeMarks('outline');
  expect(outlines).toHaveLength(2);
  const [capsule, diamond] = outlines;
  expect(capsule).toMatchObject({
    kind: 'outline',
    color: ink(secondary),
    outline: 1.8,
  });
  expect(capsule?.high).not.toEqual(capsule?.low);
  expect(capsule?.mean).toEqual(expect.any(Number));
  expect(diamond).toMatchObject({
    kind: 'outline',
    color: ink(secondary),
    contrast: ink(appColorPalettes.light.surface),
    outline: 1.8,
  });
  expect(diamond?.high).toEqual(diamond?.low);
  expect(mountedRangeDrawings().flatMap(plot => plot.guides)).toHaveLength(2);
});

test('selects and reads one day at a time with both components', async () => {
  await render(overview(rangeData(128, 82)));
  const plot = screen.getByTestId('pressure-plot');
  expect(plot.props.accessibilityLabel).toContain(
    '12월 10일, 수축기 평균 125 (120–130), 이완기 평균 85 (80–90) mmHg, 측정 2회',
  );
  expect(plot.props.accessibilityLabel).toContain('12월 11일 기록 없음');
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
    '12월 10일, 수축기 평균 125 (120–130), 이완기 평균 85 (80–90) mmHg, 측정 2회',
    '12월 11일 기록 없음',
    '12월 12일, 수축기 평균 128, 이완기 평균 82 mmHg, 측정 1회',
    '12월 12일, 수축기 평균 128, 이완기 평균 82 mmHg, 측정 1회',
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
      `"color":${String(processColor(danger))}`,
    );
    expect(JSON.stringify(view.toJSON())).toContain(
      `"color":${String(processColor(primaryText))}`,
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
  const drawing = mountedRangeDrawings()[0]!;
  const getLines = (id: string) =>
    drawing.trends.filter(trend => trend.seriesId === id);
  const systolic = getLines('systolic');
  const diastolic = getLines('diastolic');
  for (const lines of [systolic, diastolic])
    expect(lines.map(line => line.gap)).toEqual([false, true, false]);
  expect(systolic.map(line => line.x1)).toEqual(diastolic.map(line => line.x1));
  expect(systolic.map(line => line.x2)).toEqual(diastolic.map(line => line.x2));
  expect(screen.getAllByTestId('chart-range-bucket', hidden)).toHaveLength(8);
  const daily = drawing.marks.filter(mark => mark.kind === 'daily');
  expect(daily.filter(mark => mark.high !== mark.low)).toHaveLength(2);
  expect(screen.getByText('이완기')).toBeTruthy();
  expect(screen.getByText('수축기')).toBeTruthy();
  expect(screen.queryByText('점선: 측정 공백')).toBeNull();
  expect(systolic[0]?.color).toEqual(
    ink(overviewPressureColors.light.systolic),
  );
  expect(diastolic[0]?.color).toEqual(
    ink(overviewPressureColors.light.diastolic),
  );
  const squares = daily.filter(mark => mark.hollow);
  expect(squares).toHaveLength(4);
  expect(squares[0]?.contrast).toEqual(ink(appColorPalettes.light.background));
  expect(drawing.guides).toHaveLength(2);
  expect(drawing.dashedGuides).toBe(true);

  const plot = () => screen.getByTestId('pressure-plot');
  expect(plot().props.accessibilityLabel).toContain('12월 11일 기록 없음');
  const labels = [];
  for (let index = 0; index < 4; index += 1) {
    await fireEvent(plot(), 'accessibilityAction', {
      nativeEvent: { actionName: 'increment' },
    });
    labels.push(plot().props.accessibilityLabel);
  }
  expect(labels[0]).toContain('12월 9일');
  expect(labels[1]).toContain(
    '12월 10일, 수축기 평균 125 (120–130), 이완기 평균 85 (80–90) mmHg, 측정 2회',
  );
  expect(labels[2]).toContain('12월 12일');
  expect(labels[3]).toContain('12월 13일');
});
