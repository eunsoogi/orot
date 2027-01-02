import type { chartRangeGeometry } from './chartRangeGeometry';

type RangeMark = NonNullable<
  ReturnType<typeof chartRangeGeometry>
>['marks'][number];
const dayMs = 86_400_000;

/** Joins real daily means only. A gap has no intermediate mark or target. */
export function chartDailyRangeTrend({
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
      return {
        seriesId: id,
        sourceX: end.sourceX,
        x1: start.x,
        y1: start.mean,
        x2: end.x,
        y2: end.mean,
        color: end.series.style === 'secondary' ? secondaryColor : color,
        gap,
      };
    });
  });
}

/** Shape is semantic; the native draw owner receives the original actual mean and range. */
export function chartDailyRangeMark({
  mark,
  color,
  contrast,
}: {
  readonly mark: RangeMark;
  readonly color: string;
  readonly contrast: string;
}) {
  return {
    kind: 'daily' as const,
    x: mark.x,
    high: mark.high,
    low: mark.low,
    mean: mark.mean,
    color,
    contrast,
    hollow: mark.series.style === 'secondary',
  };
}
