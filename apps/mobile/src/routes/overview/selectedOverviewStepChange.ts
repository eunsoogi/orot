import type { SqlExecutor } from '@orot/storage';
import {
  readSelectedOverviewComparisonEvidence,
  type OverviewComparisonMetric,
} from './selectedOverviewStepEvidence';

import { readSelectedOverviewSleepComparison } from './selectedOverviewSleepComparison';
import { readSelectedOverviewBloodPressureChange } from './selectedOverviewBloodPressureChange';
import { overviewComparisonFactMetrics } from './overviewComparisonMetrics';

/** Reuse the configured widget's admitted measurements and two complete
 * seven-day windows. The private source is a reproof input, not tool content. */
export async function readSelectedOverviewStepChange(
  tx: SqlExecutor,
  now: Date,
  signal: AbortSignal,
  metric: OverviewComparisonMetric | 'sleep' | 'bloodPressure' = 'steps',
) {
  // Blood pressure compares a pair; its own fact keeps both components.
  if (metric === 'bloodPressure')
    return readSelectedOverviewBloodPressureChange(tx, now, signal);
  const source =
    metric === 'sleep'
      ? await readSelectedOverviewSleepComparison(tx, now, signal)
      : await readSelectedOverviewComparisonEvidence(tx, now, signal, metric);
  const change = source?.metric.comparison;
  if (!source || !change || signal.aborted) return;
  const round =
    metric === 'heartRate'
      ? Math.trunc
      : metric !== 'bodyMass'
        ? Math.round
        : (value: number) =>
            Number(
              new Intl.NumberFormat('en-US', {
                useGrouping: false,
                maximumFractionDigits: 1,
              }).format(value),
            );
  const previous = round(change.previous);
  const recent = round(change.recent);
  // The UI rounds the actual delta, not the difference of rounded endpoints.
  const magnitude = round(Math.abs(change.recent - change.previous));
  if (
    ![previous, recent, magnitude].every(
      metric === 'bodyMass' ? Number.isFinite : Number.isSafeInteger,
    )
  )
    return;
  if (
    (metric === 'workouts' || metric === 'sleep') &&
    (change.previous < 0 || change.recent < 0)
  )
    return;
  const window = (
    dates: readonly string[],
    coverage: number,
    mean: number,
  ) => ({
    from: dates[0]!,
    through: dates[6]!,
    recordedDays: coverage,
    totalDays: 7 as const,
    mean,
  });
  const fact = Object.freeze({
    metric: overviewComparisonFactMetrics[metric],
    statistic:
      metric === 'sleep'
        ? ('compatible_sleep_sources_recorded_day_mean' as const)
        : metric === 'workouts'
          ? ('all_workout_sources_recorded_day_mean' as const)
          : ('selected_sensor_recorded_day_mean' as const),
    previous: window(change.previousDates, change.previousCoverage, previous),
    recent: window(change.recentDates, change.recentCoverage, recent),
    direction:
      magnitude === 0
        ? ('similar' as const)
        : change.recent > change.previous
          ? ('up' as const)
          : ('down' as const),
    magnitude,
    ...(metric === 'steps'
      ? {}
      : {
          unit:
            metric === 'bodyMass'
              ? 'kg'
              : metric === 'heartRate'
                ? 'count/min'
                : 'min',
        }),
  });
  return { fact, source };
}
