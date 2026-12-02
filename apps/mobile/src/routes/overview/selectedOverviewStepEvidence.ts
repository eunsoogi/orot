import { readOverviewStepDependents } from './readOverviewStepDependents';
import type { SqlExecutor } from '@orot/storage';
import {
  readHealthContextReport,
  readOverviewChartHealthContext,
} from '../../healthEvidence/healthContext/healthContextReport';
import { stableJson } from '../../aiFeatures/integration/evidenceUtils';
import {
  overviewMetricWindow,
  projectOverviewMetricSnapshot,
} from './metricLoader';
import {
  projectOverviewMetric,
  selectOverviewQuantitySeries,
} from './metricProjection';
import { readOverviewPreferenceProof } from './selectedOverviewSnapshot';

export type OverviewComparisonMetric =
  'steps' | 'bodyMass' | 'workouts' | 'heartRate';

/** Local-only source equivalence. Run inside the current native guarded
 * snapshot, never on a cached widget or a provider-supplied period. */
export async function readSelectedOverviewComparisonEvidence(
  tx: SqlExecutor,
  now: Date,
  signal: AbortSignal,
  metricName: OverviewComparisonMetric,
  purpose: 'comparison' | 'daily-headline' = 'comparison',
) {
  if (signal.aborted) return;
  const { selection, witness } = await readOverviewPreferenceProof(tx);
  // The default selection can display ordinary heart rate without a preference row.
  if (
    !selection.includes(metricName) ||
    (!witness && metricName !== 'heartRate') ||
    signal.aborted
  )
    return;
  const steps = metricName === 'steps';
  const { concept, unit } = {
    steps: { concept: 'step_count', unit: 'count' },
    bodyMass: { concept: 'body_mass', unit: 'kg' },
    workouts: { concept: 'workout_duration', unit: 'min' },
    heartRate: { concept: 'heart_rate', unit: 'count/min' },
  }[metricName];
  const window = overviewMetricWindow(now);
  const chartReport = await readOverviewChartHealthContext(tx, window);
  if (signal.aborted) return;
  const chartSeries = selectOverviewQuantitySeries(
    chartReport,
    metricName,
    concept,
    unit,
  );
  if (!chartSeries) return;
  const capped = 'quantity_sensor_series_limit_reached';
  if (chartReport.limitations.includes(capped)) return;
  // Other comparison metrics already have the canonical series in this protected
  // transaction. Do not run a broad measurements report or its heart/workout enrichment.
  const period = steps
    ? await readHealthContextReport(tx, window, ['activity'], signal)
    : chartReport;
  if (signal.aborted || period.limitations.includes(capped)) return;
  const chosen = steps
    ? period.quantities.filter(
        series =>
          series.concept === concept &&
          series.unit === unit &&
          series.source === chartSeries.source,
      )
    : [chartSeries];
  // Keep the existing independent Steps match and the exact same local sensor.
  if (chosen.length !== 1 || stableJson(chosen[0]) !== stableJson(chartSeries))
    return;
  // For tool comparisons, use the display's recognized source and unit
  // compatibility. The existing daily Steps lookup still uses its own proof.
  const comparing = purpose === 'comparison';
  const metric = comparing
    ? (await projectOverviewMetricSnapshot(tx, now, [], chartReport)).metrics[
        metricName
      ]
    : projectOverviewMetric(chartReport, metricName, '');
  if (signal.aborted || !metric || (comparing && !metric.comparison)) return;
  const days = steps
    ? period.days
    : period.days.filter(day => !day.partial).slice(-14);
  const dates = new Set(days.map(day => day.date));
  const series = steps
    ? chosen[0]!
    : {
        ...chosen[0]!,
        days: chosen[0]!.days.filter(day => dates.has(day.date)),
      };
  const observations = await readOverviewStepDependents(
    tx,
    days,
    series,
    signal,
    metricName,
  );
  if (!observations) return;
  return {
    metric,
    period,
    matchedSeries: chosen[0]!,
    observations,
    selectionWitness: witness,
  };
}

/** Daily Steps has always bound the full activity report's write generations.
 * A chart-only comparison source cannot be substituted for that receipt. */
export async function readSelectedOverviewStepEvidence(
  tx: SqlExecutor,
  now: Date,
  signal: AbortSignal,
) {
  const source = await readSelectedOverviewComparisonEvidence(
    tx,
    now,
    signal,
    'steps',
    'daily-headline',
  );
  const period = source?.period;
  if (
    !source ||
    !period ||
    !('mutationGeneration' in period) ||
    !('deletionGeneration' in period) ||
    typeof period.mutationGeneration !== 'number' ||
    typeof period.deletionGeneration !== 'number'
  )
    return;
  return { ...source, period };
}
