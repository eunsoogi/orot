import { readOverviewStepDependents } from './readOverviewStepDependents';
import type { SqlExecutor } from '@orot/storage';
import {
  readHealthContextReport,
  readOverviewChartHealthContext,
} from '../../healthEvidence/healthContext/healthContextReport';
import { stableJson } from '../../aiFeatures/integration/evidenceUtils';
import { overviewMetricWindow } from './metricLoader';
import {
  projectOverviewMetric,
  selectOverviewQuantitySeries,
} from './metricProjection';
import { readOverviewPreferenceProof } from './selectedOverviewSnapshot';

/** Local-only source equivalence. Run inside the current native guarded
 * snapshot, never on a cached widget or a provider-supplied period. */
export async function readSelectedOverviewStepEvidence(
  tx: SqlExecutor,
  now: Date,
  signal: AbortSignal,
) {
  if (signal.aborted) return;
  const { selection, witness } = await readOverviewPreferenceProof(tx);
  if (!selection.includes('steps') || !witness || signal.aborted) return;
  const window = overviewMetricWindow(now);
  const chartReport = await readOverviewChartHealthContext(tx, window);
  if (signal.aborted) return;
  const chartSeries = selectOverviewQuantitySeries(
    chartReport,
    'steps',
    'step_count',
    'count',
  );
  if (!chartSeries) return;
  const capped = 'quantity_sensor_series_limit_reached';
  if (chartReport.limitations.includes(capped)) return;
  const period = await readHealthContextReport(
    tx,
    window,
    ['activity'],
    signal,
  );
  if (signal.aborted || period.limitations.includes(capped)) return;
  const chosen = period.quantities.filter(
    series =>
      series.concept === 'step_count' &&
      series.unit === 'count' &&
      series.source === chartSeries.source,
  );
  // A matching displayed number or a device label alone is not evidence.
  // Require the actual same selected sensor series and every underlying day.
  if (chosen.length !== 1 || stableJson(chosen[0]) !== stableJson(chartSeries))
    return;
  const metric = projectOverviewMetric(chartReport, 'steps', '');
  if (!metric) return;
  const observations = await readOverviewStepDependents(
    tx,
    period.days,
    chosen[0]!,
    signal,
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
