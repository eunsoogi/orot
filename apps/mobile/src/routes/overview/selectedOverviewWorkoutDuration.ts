import type { SqlExecutor } from '@orot/storage';
import { projectOverviewMetricSnapshot } from './metricLoader';
import { readOverviewPreferenceProof } from './selectedOverviewSnapshot';

export type SelectedOverviewWorkoutDuration = Readonly<{
  metric: 'workout_duration';
  statistic: 'selected_sensor_daily_sum';
  date: string;
  unit: 'min';
  value: number;
}>;

/** Inside the owning protected Overview reader only. The widget selects one
 * sensor and shows its latest admitted local-day sum, not its latest workout
 * or combined activity. Return neither history nor other health projections. */
export async function readSelectedOverviewWorkoutDuration(
  tx: SqlExecutor,
  now: Date,
  signal: AbortSignal,
): Promise<SelectedOverviewWorkoutDuration | undefined> {
  if (signal.aborted) return;
  const { selection, witness } = await readOverviewPreferenceProof(tx);
  if (signal.aborted || !witness || !selection.includes('workouts')) return;

  // Keep the same window, source ordering and limits as the actual card.
  const chart = await projectOverviewMetricSnapshot(tx, now, ['workouts']);
  const workout = chart.metrics.workouts;
  if (signal.aborted || chart.quantityTruncated || workout?.unit !== 'min')
    return;
  const { date, value } = workout.latest;
  if (!Number.isFinite(value) || value < 0) return;

  // The card rounds the aggregate once before formatting hours and minutes.
  return {
    metric: 'workout_duration',
    statistic: 'selected_sensor_daily_sum',
    date,
    unit: 'min',
    value: Math.round(value),
  };
}
