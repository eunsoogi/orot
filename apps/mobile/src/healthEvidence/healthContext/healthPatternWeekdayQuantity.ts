import { compareTimestamps } from '@orot/domain';
import type { HealthPatternPlan } from './healthPatternCatalog';
import {
  weekdayWeekendAvailability,
  weekdayWeekendMetric,
} from './healthPatternWeekdayWeekend';
import {
  pairedPatternPressure,
  pressureSelectors,
} from './healthPatternPairedPressure';
import type {
  HealthContextDay,
  HealthPatternQuantitySelector,
  HealthQuantitySeries,
} from './types';

const mass = { concept: 'body_mass', unit: 'kg' } as const;
export const weekdayQuantityMetrics = [
  'body-mass',
  'systolic-pressure',
  'diastolic-pressure',
] as const;
type Metric = (typeof weekdayQuantityMetrics)[number];

export function weekdayQuantityMetric(plan: HealthPatternPlan) {
  const admitted = weekdayWeekendMetric(plan);
  return weekdayQuantityMetrics.find(metric => metric === admitted);
}

export function weekdayQuantitySelectors(
  metric: Metric,
): readonly HealthPatternQuantitySelector[] {
  return metric === 'body-mass'
    ? [{ ...mass, capture: true }]
    : [
        {
          ...pressureSelectors['systolic-pressure'],
          ...(metric === 'systolic-pressure' ? { capture: true as const } : {}),
        },
        {
          ...pressureSelectors['diastolic-pressure'],
          ...(metric === 'diastolic-pressure'
            ? { capture: true as const }
            : {}),
        },
      ];
}

/** Matched local singleton measurement points, not arbitrary time-of-week averages. */
export function weekdayQuantityPoints(
  days: readonly HealthContextDay[],
  quantities: readonly HealthQuantitySeries[],
  metric: Metric,
) {
  const calendar = new Map(
    days.filter(day => !day.partial).map(day => [day.date, day]),
  );
  const weights = quantities.filter(
    row => row.concept === mass.concept && row.unit === mass.unit,
  );
  const selected =
    metric === 'body-mass'
      ? weights.length === 1 && weights[0]
        ? { source: weights[0].source, points: weights[0].days }
        : undefined
      : pairedPatternPressure(quantities, metric);
  if (!selected || !selected.source.split(':').every(Boolean)) return;
  const seen = new Set<string>();
  const points = selected.points.filter(point => {
    const day = calendar.get(point.date);
    return (
      day &&
      point.samples === 1 &&
      point.firstAt === point.lastAt &&
      Number.isFinite(point.latest) &&
      point.latest > 0 &&
      compareTimestamps(point.firstAt, day.fromInclusive) >= 0 &&
      compareTimestamps(point.firstAt, day.toExclusive) < 0
    );
  });
  for (const point of points) {
    if (seen.has(point.date)) return;
    seen.add(point.date);
  }
  return { source: selected.source, points };
}

/** Reuses the current aggregate and the same civil-day count as the selected
 * comparison. This path holds no raw measurement or provider authority. */
export function weekdayQuantityAvailability(
  days: readonly HealthContextDay[],
  quantities: readonly HealthQuantitySeries[],
  canSelect: (plan: HealthPatternPlan) => boolean,
) {
  return weekdayQuantityMetrics.flatMap(metric => {
    const available = weekdayQuantityPoints(days, quantities, metric);
    return available
      ? weekdayWeekendAvailability(
          metric,
          available.points.map(point => point.date),
          canSelect,
        )
      : [];
  });
}
