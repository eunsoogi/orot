import { Pressable, StyleSheet, View } from 'react-native';
import { NativeRangeDrawing, type RangeDrawing } from './NativeRangePlot';
import { chartRangeGeometry } from './chartRangeGeometry';
import {
  chartDailyRangeMark,
  chartDailyRangeTrend,
} from './ChartDailyRangeTrend';
import { chartRangeOutlineMark } from './ChartRangeOutlineMark';
import {
  formatChartTick,
  formatChartTimeTick,
  formatRangeAxisValue,
} from './format';
import type { ChartAxis, ChartSeries } from './types';

export type ChartBucketSelect = (
  value: {
    x: string;
    seriesId: string;
    position: { x: number; y: number };
  } | null,
) => void;

/** Floating ranges have no zero baseline. Only paired daily pressure adds a mean trend. */
export function ChartRangeRenderer({
  series,
  axis,
  xWindow,
  width,
  height,
  color,
  secondaryColor,
  contrast,
  labels,
  guideColor,
  fontSize,
  offsetY,
  onSelect,
  wholeBpm = false,
  heartRateBpm = false,
  wholeAxis = false,
  connectDailyMeans = false,
}: {
  series: readonly ChartSeries[];
  axis: ChartAxis;
  xWindow?: import('./types').ChartTimeWindow;
  width: number;
  height: number;
  color: string;
  /** When set, secondary series are drawn hollow in this colour. */
  secondaryColor?: string;
  contrast: string;
  labels: string;
  guideColor: string;
  fontSize: number;
  offsetY: number;
  onSelect?: ChartBucketSelect;
  wholeBpm?: boolean;
  heartRateBpm?: boolean;
  /** Scale labels in whole units, matching the rounded headline values. */
  wholeAxis?: boolean;
  connectDailyMeans?: boolean;
}) {
  // Keep scale labels away from range strokes; compact widths still expose exact values to AX.
  const axisLabelWidth =
    width >= 10 * fontSize ? (heartRateBpm ? 5.2 : 3.8) * fontSize : 0;
  const plot = chartRangeGeometry(
    series,
    width,
    height,
    axis,
    axisLabelWidth,
    xWindow,
    connectDailyMeans,
  );
  if (!plot) return null;
  // The native drawing consumes the exact coordinates of the existing app geometry.
  const drawing: RangeDrawing = {
    guideColor,
    dashedGuides: connectDailyMeans,
    guideEnd: width - axisLabelWidth,
    guides: plot.valueTicks.map(tick => tick.y),
    trends:
      connectDailyMeans && secondaryColor
        ? chartDailyRangeTrend({ marks: plot.marks, color, secondaryColor })
        : [],
    marks: plot.marks.map(mark => {
      if (connectDailyMeans && secondaryColor)
        return chartDailyRangeMark({
          mark,
          contrast,
          color: mark.series.style === 'secondary' ? secondaryColor : color,
        });
      if (secondaryColor && mark.series.style === 'secondary')
        return chartRangeOutlineMark({ mark, color: secondaryColor, contrast });
      return {
        kind: mark.high === mark.low ? (wholeBpm ? 'flat' : 'single') : 'span',
        x: mark.x,
        high: mark.high,
        low: mark.low,
        mean: mark.mean,
        stroke: mark.stroke,
        flatHalfWidth: 3,
        color,
        contrast,
      };
    }),
    labels: [
      ...(axisLabelWidth
        ? plot.valueTicks.map(tick => ({
            x: width - 2,
            baseline: Math.max(fontSize, tick.y + fontSize / 3),
            anchor: 'end' as const,
            text: formatRangeAxisValue(tick.value, heartRateBpm, wholeAxis),
          }))
        : []),
      ...plot.ticks.map(at => ({
        x:
          plot.first === plot.last
            ? width / 2
            : at === plot.first
              ? 8
              : width - 8,
        baseline: height - 5,
        anchor:
          plot.first === plot.last
            ? ('middle' as const)
            : at === plot.first
              ? ('start' as const)
              : ('end' as const),
        text:
          axis === 'day'
            ? formatChartTick(new Date(at).toISOString().slice(0, 10), 'day')
            : formatChartTimeTick(at),
      })),
    ],
    labelColor: labels,
    fontSize,
  };
  return (
    <View style={[styles.plot, { width, height }]} testID="chart-range-plot">
      <NativeRangeDrawing
        style={StyleSheet.absoluteFill}
        testID="chart-range-native-drawing"
        drawing={drawing}
        pointerEvents="none"
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      />
      {/* Keep the existing source order and existing transparent target rectangles.
          The enclosing ChartPlot remains the sole spoken chart owner. */}
      {onSelect
        ? plot.marks.map((mark, i) => (
            <Pressable
              key={`${mark.series.id}-${mark.sourceX}-${i}`}
              testID="chart-range-bucket"
              accessible={false}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={[
                styles.bucket,
                {
                  left: Math.max(0, mark.x - 10),
                  top: Math.max(0, mark.high - 12),
                  height: Math.min(
                    height,
                    Math.max(32, mark.low - mark.high + 18),
                  ),
                },
              ]}
              onPress={() =>
                onSelect({
                  x: mark.sourceX,
                  seriesId: mark.series.id,
                  position: { x: mark.x, y: mark.high + offsetY },
                })
              }
            />
          ))
        : null}
    </View>
  );
}

const styles = StyleSheet.create({
  plot: { overflow: 'hidden' },
  bucket: { position: 'absolute', width: 20 },
});
