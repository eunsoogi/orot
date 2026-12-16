import { mockMeasureInWindow } from '../../../../test-support/measureInWindow';
import { ChartTooltipHost } from '../ChartTooltipHost';
import { Dimensions, StyleSheet } from 'react-native';
import {
  captureDisplayTransitions,
  exerciseDisplayTransitions,
  monitorDisplayCommits,
} from '../../../../test-support/displayTransitions';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ChartPlot } from '../ChartPlot';
import { chartRangeGeometry } from '../chartRangeGeometry';
import type { ChartData } from '../types';

const data: ChartData = {
  metric: 'heartRate',
  coverage: {
    requested: 'synthetic',
    displayed: 'synthetic',
    status: 'partial',
  },
  series: [
    {
      id: 'heartRate',
      label: '심박수',
      style: 'primary',
      unit: 'count/min',
      points: [
        {
          x: '2035-01-01',
          value: 70,
          source: 'synthetic',
          range: { minimum: 60, maximum: 100, samples: 3 },
        },
        { x: '2035-01-02', value: null, source: 'synthetic' },
        {
          x: '2035-01-03',
          value: 85,
          source: 'synthetic',
          range: { minimum: 85, maximum: 85, samples: 1 },
        },
      ],
    },
  ],
};

test('keeps the middle bucket blank and maps the mean to its true position between sampled extrema', () => {
  const plot = chartRangeGeometry(data.series, 200, 110, 'day');
  expect(plot?.marks.map(mark => mark.sourceX)).toEqual([
    '2035-01-01',
    '2035-01-03',
  ]);
  const [span, single] = plot!.marks;
  expect((span!.low - span!.mean) / (span!.low - span!.high)).toBeCloseTo(0.25);
  expect(single!.x).toBeGreaterThan(span!.x);
  expect(single!.low).toBe(single!.high);
  expect(single!.mean).toBe(single!.high);
});

test('shows a span and independent mean marker while exposing accessible bounds, dates, and missing buckets', async () => {
  await render(
    <ChartPlot
      data={data}
      width={240}
      height={112}
      kind="range"
      title="심박수"
      testID="heart"
      hideDetails
      barTooltip
    />,
  );
  const renderer = { includeHiddenElements: true };
  expect(
    screen.getAllByTestId('chart-range-horizontal-guide', renderer),
  ).toHaveLength(2);
  expect(screen.getAllByTestId('chart-range-span', renderer)).toHaveLength(1);
  expect(screen.getAllByTestId('chart-range-mean', renderer)).toHaveLength(1);
  expect(screen.getAllByTestId('chart-range-single', renderer)).toHaveLength(1);
  const plot = screen.getByTestId('heart-plot');
  expect(plot.props.accessibilityLabel).toMatch(
    /2035-01-01.*최저 60 BPM, 최고 100 BPM, 평균 70 BPM/,
  );
  expect(plot.props.accessibilityLabel).toMatch(/2035-01-02.*측정되지 않음/);
  await fireEvent(plot, 'accessibilityAction', {
    nativeEvent: { actionName: 'increment' },
  });
  expect(plot.props.accessibilityLabel).toMatch(/2035-01-01.*평균 70 BPM/);
  await fireEvent(plot, 'accessibilityAction', {
    nativeEvent: { actionName: 'increment' },
  });
  expect(plot.props.accessibilityLabel).toMatch(/2035-01-02.*측정되지 않음/);
});

test('keeps a selected heart-rate range and its measured callout until the user dismisses it', async () => {
  const app = captureDisplayTransitions();

  const measure = mockMeasureInWindow(function (
    this: { props: { testID?: string } },
    callback,
  ) {
    if (this.props.testID === 'heart-host') callback(0, 0, 390, 1000);
    if (this.props.testID === 'heart-plot-anchor') callback(20, 220, 240, 112);
  });
  const size = { width: 390, height: 680, scale: 3, fontScale: 1 };
  const previous = {
    window: Dimensions.get('window'),
    screen: Dimensions.get('screen'),
  };
  await act(async () => Dimensions.set({ window: size, screen: size }));
  const commits = monitorDisplayCommits(
    <ChartTooltipHost testID="heart-host">
      <ChartPlot
        data={data}
        width={240}
        height={112}
        kind="range"
        title="심박수"
        testID="heart"
        hideDetails
        barTooltip
      />
    </ChartTooltipHost>,
  );
  const view = await render(commits.tree);
  const hidden = { includeHiddenElements: true };
  const tooltip = () => screen.getByTestId('heart-plot-tooltip', hidden);
  try {
    const mark = screen.getAllByTestId('chart-range-bucket', hidden)[0]!;
    await fireEvent.press(mark);
    await fireEvent(tooltip(), 'layout', {
      nativeEvent: { layout: { width: 240, height: 40 } },
    });
    const shown = tooltip();
    const frame = StyleSheet.flatten(shown.props.style);
    expect(frame).toMatchObject({ opacity: 1, position: 'absolute' });
    const expectSame = () => {
      expect(tooltip()).toBe(shown);
      expect(shown).toHaveTextContent(/평균 70 BPM/);
      expect(StyleSheet.flatten(shown.props.style)).toEqual(frame);
    };
    expectSame();
    commits.watch(expectSame);
    await exerciseDisplayTransitions(app, expectSame);
    commits.stop();
    await fireEvent.press(mark);
    expect(screen.queryByTestId('heart-plot-tooltip', hidden)).toBeNull();
  } finally {
    await view.unmount();
    measure.mockRestore();
    app.restore();
    await act(async () => Dimensions.set(previous));
  }
});
