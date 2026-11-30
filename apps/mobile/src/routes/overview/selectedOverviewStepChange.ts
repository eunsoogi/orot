import type { SqlExecutor } from '@orot/storage';
import { readSelectedOverviewStepEvidence } from './selectedOverviewStepEvidence';

/** Reuse the exact Steps widget's chosen sensor, provenance and two complete
 * seven-day windows. The private source is a reproof input, not tool content. */
export async function readSelectedOverviewStepChange(
  tx: SqlExecutor,
  now: Date,
  signal: AbortSignal,
) {
  const source = await readSelectedOverviewStepEvidence(tx, now, signal);
  const change = source?.metric.comparison;
  if (!source || !change || signal.aborted) return;
  const previous = Math.round(change.previous);
  const recent = Math.round(change.recent);
  // The UI rounds the actual delta, not the difference of rounded endpoints.
  const magnitude = Math.round(Math.abs(change.recent - change.previous));
  if (![previous, recent, magnitude].every(Number.isSafeInteger)) return;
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
    metric: 'steps' as const,
    statistic: 'selected_sensor_recorded_day_mean' as const,
    previous: window(change.previousDates, change.previousCoverage, previous),
    recent: window(change.recentDates, change.recentCoverage, recent),
    direction:
      magnitude === 0
        ? ('similar' as const)
        : change.recent > change.previous
          ? ('up' as const)
          : ('down' as const),
    magnitude,
  });
  return { fact, source };
}
