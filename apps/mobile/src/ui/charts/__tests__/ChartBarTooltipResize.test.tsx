import { act, render, screen } from '@testing-library/react-native';
import { installChartBarTooltipTestMeasurements } from '../testSupport/chartBarTooltipFixture';
import { ChartPlot } from '../ChartPlot';
import { ChartTooltipHost } from '../ChartTooltipHost';
import type { ChartData } from '../types';

const mockMounted = jest.fn();
jest.mock('react-native-chart-kit/v2', () => {
  const { useEffect } = require('react');
  const { View } = require('react-native');
  return {
    ChartKitProvider: ({ children }: { children: React.ReactNode }) => children,
    BarChart: (props: object) => {
      useEffect(() => mockMounted(), []);
      return <View {...props} testID="bars" />;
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
const bars = () => screen.getByTestId('bars', { includeHiddenElements: true });

beforeEach(() => mockMounted.mockClear());

test('an 84pt rail shift keeps the plot and its chart mounted', async () => {
  const view = await render(plot(404));
  const anchor = screen.getByTestId('chart-plot-anchor');
  await view.rerender(plot(320));
  expect(screen.getByTestId('chart-plot-anchor') === anchor).toBe(true);
  expect(bars().props.width).toBe(320);
  expect(mockMounted).toHaveBeenCalledTimes(1);
});

test('a resize drops the highlight that the chart library keeps', async () => {
  const view = await render(plot(404));
  await act(() =>
    bars().props.interaction.onSelect({
      x: '2026-01-01',
      seriesKey: 'sleep',
      position: { x: 80, y: 90 },
    }),
  );
  await view.rerender(plot(320));
  expect(mockMounted).toHaveBeenCalledTimes(2);
  await view.rerender(plot(404));
  expect(mockMounted).toHaveBeenCalledTimes(2);
});
