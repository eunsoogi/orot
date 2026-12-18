import { formatNumber, t } from '../../i18n';

export function formatDailyReportMeasurement(amount: number) {
  return formatNumber(amount, { maximumFractionDigits: 2 });
}

type Point = {
  index: number;
  amount: number;
  concept: string;
  unit: string;
  pointMeasurement: boolean;
};

/** Only comparable point samples describe a range. The caller groups by
 * metric, unit and provenance and excludes contradictory evidence. */
export function routineMeasurement(
  group: readonly Point[],
  blocked: ReadonlySet<number>,
  summarized: Set<string>,
) {
  // Interval samples can share the metric, unit and source of valid points.
  // Exclude them before checking point eligibility or selecting extrema.
  const points = group.filter(item => item.pointMeasurement);
  const first = points[0];
  if (
    !first ||
    summarized.has(first.concept) ||
    points.some(
      item =>
        !Number.isFinite(item.amount) ||
        item.amount <= 0 ||
        blocked.has(item.index),
    )
  )
    return undefined;

  summarized.add(first.concept);
  const min = points.reduce((best, item) =>
    item.amount < best.amount ? item : best,
  );
  const max = points.reduce((best, item) =>
    item.amount > best.amount ? item : best,
  );
  const displayMin = formatDailyReportMeasurement(min.amount);
  const displayMax = formatDailyReportMeasurement(max.amount);
  return {
    text: t(
      displayMin === displayMax
        ? 'dailyReport.analysis.point'
        : 'dailyReport.analysis.range',
      {
        metric: first.concept,
        min: displayMin,
        max: displayMax,
        unit: first.unit,
      },
    ),
    indexes: [min.index, max.index],
  };
}
