import { Circle, G, Line, Rect } from 'react-native-svg';
import type { chartRangeGeometry } from './chartRangeGeometry';

type RangeMark = NonNullable<
  ReturnType<typeof chartRangeGeometry>
>['marks'][number];
const dayMs = 86_400_000;

/** Joins real daily means only. A gap has no intermediate mark or target. */
export function ChartDailyRangeTrend({
  marks,
  color,
  secondaryColor,
}: {
  readonly marks: readonly RangeMark[];
  readonly color: string;
  readonly secondaryColor: string;
}) {
  const bySeries = new Map<string, RangeMark[]>();
  for (const mark of marks) {
    const group = bySeries.get(mark.series.id) ?? [];
    group.push(mark);
    bySeries.set(mark.series.id, group);
  }
  return [...bySeries.entries()].flatMap(([id, group]) => {
    group.sort((a, b) => a.sourceX.localeCompare(b.sourceX));
    return group.slice(1).map((end, index) => {
      const start = group[index]!;
      const gap = Date.parse(end.sourceX) - Date.parse(start.sourceX) > dayMs;
      return (
        <Line
          key={`${id}-${end.sourceX}`}
          testID={`chart-daily-range-trend-${id}`}
          x1={start.x}
          y1={start.mean}
          x2={end.x}
          y2={end.mean}
          stroke={end.series.style === 'secondary' ? secondaryColor : color}
          strokeWidth={1.5}
          strokeDasharray={gap ? [4, 4] : undefined}
          pointerEvents="none"
        />
      );
    });
  });
}

export function ChartDailyRangeMark({
  mark,
  color,
  contrast,
}: {
  readonly mark: RangeMark;
  readonly color: string;
  readonly contrast: string;
}) {
  return (
    <G>
      {mark.high !== mark.low ? (
        <Line
          testID="chart-daily-range-min-max"
          x1={mark.x}
          x2={mark.x}
          y1={mark.high}
          y2={mark.low}
          stroke={color}
          strokeWidth={1.5}
          strokeLinecap="round"
        />
      ) : null}
      {mark.series.style === 'secondary' ? (
        <Rect
          x={mark.x - 2.5}
          y={mark.mean - 2.5}
          width={5}
          height={5}
          fill={contrast}
          stroke={color}
          strokeWidth={1.5}
          rx={1}
          testID="chart-daily-range-hollow-square"
        />
      ) : (
        <Circle cx={mark.x} cy={mark.mean} r={2.5} fill={color} />
      )}
    </G>
  );
}
