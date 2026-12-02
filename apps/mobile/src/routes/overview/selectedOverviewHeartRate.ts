import type { SqlExecutor } from '@orot/storage';
import { readOverviewChartHealthContext } from '../../healthEvidence/healthContext/healthContextReport';
import { overviewMetricWindow } from './overviewMetricWindow';
import {
  projectOverviewMetric,
  selectOverviewQuantitySeries,
} from './metricProjection';
import { readOverviewStepDependents } from './readOverviewStepDependents';
import { readOverviewPreferenceProof } from './selectedOverviewSnapshot';

/** Retain the complete selected-sensor day behind the displayed mean in one
 * protected snapshot. Reject truncated series and incomplete membership. */
export async function readSelectedOverviewHeartRate(
  tx: SqlExecutor,
  now: Date,
  signal: AbortSignal,
) {
  if (signal.aborted) return;
  const preference = await readOverviewPreferenceProof(tx);
  if (!preference.selection.includes('heartRate') || !preference.witness)
    return;
  const report = await readOverviewChartHealthContext(
    tx,
    overviewMetricWindow(now),
  );
  if (
    signal.aborted ||
    report.limitations.includes('quantity_sensor_series_limit_reached')
  )
    return;
  const series = selectOverviewQuantitySeries(
    report,
    'heartRate',
    'heart_rate',
    'count/min',
  );
  const day = series?.days.at(-1);
  const projected = projectOverviewMetric(report, 'heartRate', '');
  const interval = report.days.find(item => item.date === day?.date);
  if (!series || !day || !interval || !projected) return;
  const observations = await readOverviewStepDependents(
    tx,
    [interval],
    { ...series, days: [day] },
    signal,
    'heartRate',
  );
  if (!observations || signal.aborted) return;
  return {
    fact: {
      metric: 'heart_rate' as const,
      statistic: 'selected_sensor_daily_mean' as const,
      date: projected.latest.date,
      value: Math.trunc(projected.latest.value),
      unit: 'count/min' as const,
    },
    observations,
    selectionWitness: preference.witness,
    interval: {
      fromInclusive: interval.fromInclusive,
      toExclusive: interval.toExclusive,
    },
  };
}
