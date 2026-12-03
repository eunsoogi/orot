import { t } from '../../i18n';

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
  const first = group[0]!;
  if (
    summarized.has(first.concept) ||
    group.some(
      item =>
        !item.pointMeasurement ||
        !Number.isFinite(item.amount) ||
        item.amount <= 0 ||
        blocked.has(item.index),
    )
  )
    return undefined;

  summarized.add(first.concept);
  const min = group.reduce((best, item) =>
    item.amount < best.amount ? item : best,
  );
  const max = group.reduce((best, item) =>
    item.amount > best.amount ? item : best,
  );
  return {
    text: t(
      min.amount === max.amount
        ? 'dailyReport.analysis.point'
        : 'dailyReport.analysis.range',
      {
        metric: first.concept,
        min: min.amount,
        max: max.amount,
        unit: first.unit,
      },
    ),
    indexes: [min.index, max.index],
  };
}
