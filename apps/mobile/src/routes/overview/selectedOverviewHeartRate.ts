import type { SqlExecutor } from '@orot/storage';
import { HealthObservationSchema } from '@orot/domain';
import { readOverviewChartHealthContext } from '../../healthEvidence/healthContext/healthContextReport';
import { overviewMetricWindow } from './overviewMetricWindow';
import {
  projectOverviewMetric,
  selectOverviewQuantitySeries,
} from './metricProjection';
import { readOverviewStepDependents } from './readOverviewStepDependents';
import { readOverviewPreferenceProof } from './selectedOverviewSnapshot';
import { projectOverviewDerivedHeartRate } from './overviewDerivedHeartRate';

const derivedMetrics = {
  resting_heart_rate: 'restingHeartRate',
  walking_heart_rate_average: 'walkingHeartRate',
} as const;

export type OverviewHeartRateCategory =
  'ordinary_average' | keyof typeof derivedMetrics;

/** Retain the complete selected-sensor day behind the displayed mean in one
 * protected snapshot. Reject truncated series and incomplete membership. */
export async function readSelectedOverviewHeartRate(
  tx: SqlExecutor,
  now: Date,
  signal: AbortSignal,
  category: OverviewHeartRateCategory = 'ordinary_average',
) {
  if (signal.aborted) return;
  const preference = await readOverviewPreferenceProof(tx);
  if (!preference.selection.includes('heartRate')) return;
  const report = await readOverviewChartHealthContext(
    tx,
    overviewMetricWindow(now),
  );
  if (
    signal.aborted ||
    report.limitations.includes('quantity_sensor_series_limit_reached')
  )
    return;
  if (category !== 'ordinary_average') {
    let ids: unknown;
    const metric = await projectOverviewDerivedHeartRate(
      tx,
      report,
      derivedMetrics[category],
      value => {
        ids = value;
      },
    );
    const interval = report.days.find(day => day.date === metric?.latest.date);
    if (signal.aborted || !metric || !interval || typeof ids !== 'string')
      return;
    const memberIds: unknown = JSON.parse(ids);
    if (
      !Array.isArray(memberIds) ||
      !memberIds.length ||
      memberIds.length > 4096
    )
      return;
    // Read only IDs produced by the same native-category snapshot.
    const { rows } = await tx.execute(
      'SELECT id, payload_json FROM health_observations WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id',
      [ids],
    );
    if (signal.aborted || rows.length !== memberIds.length) return;
    const observations = rows.map(row => {
      if (typeof row.payload_json !== 'string')
        throw new Error('Overview heart rate source row malformed.');
      const record = HealthObservationSchema.parse(
        JSON.parse(row.payload_json),
      );
      if (record.id !== row.id || record.concept !== category)
        throw new Error('Overview heart rate source identity disagrees.');
      return { kind: 'health_observation' as const, record };
    });
    return {
      fact: {
        metric: category,
        statistic: 'selected_sensor_daily_mean' as const,
        date: metric.latest.date,
        value: Math.trunc(metric.latest.value),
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
