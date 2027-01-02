import {
  emitNativePlotSelection,
  nativeHealthPlot,
} from '../testSupport/nativeHealthPlotFixture';
import { act, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { installChartBarTooltipTestMeasurements } from '../testSupport/chartBarTooltipFixture';
import { ChartPlot } from '../ChartPlot';
import { ChartTooltipHost } from '../ChartTooltipHost';
import type { ChartData } from '../types';

const mockMounted = jest.fn();
jest.mock('../NativeHealthPlot', () => {
  const { useEffect } = require('react');
  const actual = jest.requireActual('../NativeHealthPlot');
  return {
    ...actual,
    NativeHealthPlotView: (
      props: React.ComponentProps<typeof actual.NativeHealthPlotView>,
    ) => {
      useEffect(() => mockMounted(), []);
      return <actual.NativeHealthPlotView {...props} />;
    },
  };
});

installChartBarTooltipTestMeasurements();
const data: ChartData = {
  metric: 'sleep',
  coverage: { requested: 'week', displayed: 'partial', status: 'partial' },
  series: [
    {
      id: 'sleep',
      label: '수면',
      style: 'primary',
      unit: 'min',
      points: [{ x: '2026-01-01', value: 90, source: 'synthetic' }],
    },
  ],
};
const plot = (width: number) => (
  <ChartTooltipHost testID="chart-host">
    <ChartPlot
      data={data}
      width={width}
      height={112}
      title="수면"
      kind="bar"
      compact
      hideDetails
      barTooltip
      testID="chart"
    />
  </ChartTooltipHost>
);
const bars = () => nativeHealthPlot('bar');

beforeEach(() => mockMounted.mockClear());

test('an 84pt rail shift keeps the plot and its chart mounted', async () => {
  const view = await render(plot(404));
  const anchor = screen.getByTestId('chart-plot-anchor');
  await view.rerender(plot(320));
  expect(screen.getByTestId('chart-plot-anchor') === anchor).toBe(true);
  expect(StyleSheet.flatten(bars().props.style).width).toBe(320);
  expect(mockMounted).toHaveBeenCalledTimes(1);
});

test('a resize drops the selected native plot highlight', async () => {
  const view = await render(plot(404));
  await act(() =>
    emitNativePlotSelection(bars(), {
      x: '2026-01-01',
      seriesId: 'sleep',
      position: { x: 80, y: 90 },
    }),
  );
  await view.rerender(plot(320));
  expect(mockMounted).toHaveBeenCalledTimes(2);
  await view.rerender(plot(404));
  expect(mockMounted).toHaveBeenCalledTimes(2);
});
