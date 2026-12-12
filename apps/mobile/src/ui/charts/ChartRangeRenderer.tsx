import Svg, { Circle, G, Line, Rect, Text as SvgText } from 'react-native-svg';
import { chartRangeGeometry } from './chartRangeGeometry';
import {
  ChartDailyRangeMark,
  ChartDailyRangeTrend,
} from './ChartDailyRangeTrend';
import { ChartRangeOutlineMark } from './ChartRangeOutlineMark';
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
  return (
    <Svg width={width} height={height} testID="chart-range-plot">
      {plot.valueTicks.map(tick => (
        <Line
          key={tick.value}
          testID="chart-range-horizontal-guide"
          x1={0}
          x2={width - axisLabelWidth}
          y1={tick.y}
          y2={tick.y}
          stroke={guideColor}
          strokeWidth={1}
          strokeDasharray={connectDailyMeans ? [2, 3] : undefined}
          pointerEvents="none"
        />
      ))}
      {connectDailyMeans && secondaryColor ? (
        <ChartDailyRangeTrend
          marks={plot.marks}
          color={color}
          secondaryColor={secondaryColor}
        />
      ) : null}
      {plot.marks.map((mark, i) => (
        <G
          key={`${mark.series.id}-${mark.sourceX}-${i}`}
          testID="chart-range-bucket"
          onPress={
            onSelect
              ? () =>
                  onSelect({
                    x: mark.sourceX,
                    seriesId: mark.series.id,
                    position: { x: mark.x, y: mark.high + offsetY },
                  })
              : undefined
          }
        >
          {onSelect ? (
            <Rect
              x={Math.max(0, mark.x - 10)}
              y={Math.max(0, mark.high - 12)}
              width={20}
              height={Math.min(height, Math.max(32, mark.low - mark.high + 18))}
              fill="transparent"
            />
          ) : null}
          {connectDailyMeans && secondaryColor ? (
            <ChartDailyRangeMark
              mark={mark}
              contrast={contrast}
              color={mark.series.style === 'secondary' ? secondaryColor : color}
            />
          ) : secondaryColor && mark.series.style === 'secondary' ? (
            <ChartRangeOutlineMark
              mark={mark}
              color={secondaryColor}
              contrast={contrast}
            />
          ) : mark.high === mark.low && wholeBpm ? (
            <Line
              testID="chart-range-flat"
              x1={mark.x - 3}
              x2={mark.x + 3}
              y1={mark.mean}
              y2={mark.mean}
              stroke={color}
              strokeWidth={Math.min(mark.stroke, 6)}
              strokeLinecap="round"
            />
          ) : mark.high === mark.low ? (
            <Circle
              testID="chart-range-single"
              cx={mark.x}
              cy={mark.mean}
              r={mark.stroke / 2}
              fill={color}
            />
          ) : (
            <>
              <Line
                testID="chart-range-span"
                x1={mark.x}
                x2={mark.x}
                y1={mark.high}
                y2={mark.low}
                stroke={color}
                strokeWidth={mark.stroke}
                strokeLinecap="round"
              />
              <Circle
                testID="chart-range-mean"
                cx={mark.x}
                cy={mark.mean}
                r={Math.max(1, mark.stroke * 0.3)}
                fill={contrast}
              />
            </>
          )}
        </G>
      ))}
      {axisLabelWidth
        ? plot.valueTicks.map(tick => (
            <SvgText
              key={tick.value}
              x={width - 2}
              y={Math.max(fontSize, tick.y + fontSize / 3)}
              textAnchor="end"
              fill={labels}
              fontSize={fontSize}
            >
              {formatRangeAxisValue(tick.value, heartRateBpm, wholeAxis)}
            </SvgText>
          ))
        : null}
      {plot.ticks.map(at => (
        <SvgText
          key={at}
          x={
            plot.first === plot.last
              ? width / 2
              : at === plot.first
                ? 8
                : width - 8
          }
          y={height - 5}
          textAnchor={
            plot.first === plot.last
              ? 'middle'
              : at === plot.first
                ? 'start'
                : 'end'
          }
          fill={labels}
          fontSize={fontSize}
        >
          {axis === 'day'
            ? formatChartTick(new Date(at).toISOString().slice(0, 10), 'day')
            : formatChartTimeTick(at)}
        </SvgText>
      ))}
    </Svg>
  );
}
