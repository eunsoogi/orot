import { useContext } from 'react';
import { View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { useNavigationGeometry } from '../NavigationGeometryProvider';
import { useNavigationContentFrame } from '../navigationContentFrame';
import { useNavigationOcclusion } from '../useNavigationContentInset';
import { ChartPlot } from '../../ui/charts/ChartPlot';
import { ChartTooltipHost } from '../../ui/charts/ChartTooltipHost';
import type { ChartData } from '../../ui/charts/types';
import {
  resolveChartTooltipViewport,
  visibleChartTooltipPane,
} from '../../ui/charts/chartTooltipPlacement';

export const chartWindowBounds = { x: 0, y: 0, width: 1000, height: 600 };
const data: ChartData = {
  metric: 'heartRate',
  coverage: { requested: 'week', displayed: 'partial', status: 'partial' },
  series: [
    {
      id: 'heartRate',
      label: 'Synthetic series',
      style: 'primary',
      unit: 'count/min',
      points: [
        {
          x: '2035-01-02',
          value: 70,
          source: 'synthetic',
          range: { minimum: 60, maximum: 100, samples: 3 },
        },
      ],
    },
  ],
};

/** Mount one chart and independently expose the clipping pane from the actual route contexts. */
export function PaintedChart() {
  const frame = useNavigationContentFrame();
  const raw = useNavigationGeometry(),
    safe = useContext(SafeAreaInsetsContext);
  const bottom = useNavigationOcclusion().scrollContentInsets.bottom;
  const viewport = resolveChartTooltipViewport(
    frame,
    raw,
    safe,
    chartWindowBounds.width,
    chartWindowBounds.height,
    bottom,
  );
  const pane = visibleChartTooltipPane(
    viewport.route,
    chartWindowBounds,
    { x: 770, y: 170 },
    raw?.usableRegions,
    viewport.bottomBarTop,
    viewport.bottomClearance,
  );
  return (
    <ChartTooltipHost testID="chart-host">
      <View
        testID="chart-pane"
        accessibilityLabel={JSON.stringify({
          route: viewport.route,
          pane,
          bottom,
          side: frame?.side,
        })}
      />
      <ChartPlot
        data={data}
        width={160}
        height={112}
        title="Synthetic plot"
        testID="chart"
        kind="range"
        hideDetails
        barTooltip
      />
    </ChartTooltipHost>
  );
}
