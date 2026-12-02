import { HealthObservationSchema } from '@orot/domain';
import {
  localQueryTimestampKey,
  localQueryTimestampKeyExpression,
  type SqlExecutor,
} from '@orot/storage';
import { defaultQuantityObservationEvidence } from '../../healthEvidence/defaultObservationEvidence';
import { currentEvidenceCondition } from '../../healthEvidence/evidenceCandidateScope';
import { readOverviewChartHealthContext } from '../../healthEvidence/healthContext/healthContextReport';
import { quantitySensorSourceSql } from '../../healthEvidence/healthContext/quantitySensorSourceSql';
import { overviewMetricWindow } from './metricLoader';
import {
  projectOverviewMetric,
  selectOverviewQuantitySeries,
} from './metricProjection';
import { readOverviewPreferenceProof } from './selectedOverviewSnapshot';

const formatCount = new Intl.NumberFormat('en-US', {
  useGrouping: false,
  maximumFractionDigits: 1,
});

/** Requires an existing protected chart transaction. Match one displayed
 * latest measurement to the winning sensor and exact original row, never
 * substitute another tracker or export a period. */
export async function readSelectedOverviewBodyMass(
  tx: SqlExecutor,
  now: Date,
  signal: AbortSignal,
) {
  if (signal.aborted) return;
  const preference = await readOverviewPreferenceProof(tx);
  if (
    !preference.selection.includes('bodyMass') ||
    !preference.witness ||
    signal.aborted
  )
    return;
  const window = overviewMetricWindow(now);
  const report = await readOverviewChartHealthContext(
    tx,
    window,
    'overview-display',
  );
  if (
    signal.aborted ||
    report.limitations.includes('quantity_sensor_series_limit_reached')
  )
    return;
  const series = selectOverviewQuantitySeries(
    report,
    'bodyMass',
    'body_mass',
    'kg',
    'overview-display',
  );
  const chosen = series?.days.at(-1);
  if (
    !series ||
    !chosen ||
    !Number.isFinite(chosen.latest) ||
    chosen.latest <= 0
  )
    return;
  const summary = projectOverviewMetric(
    report,
    'bodyMass',
    '',
    null,
    'overview-display',
  );
  if (
    signal.aborted ||
    summary?.metric !== 'bodyMass' ||
    summary.unit !== 'kg' ||
    summary.latest.date !== chosen.date ||
    summary.latest.value !== chosen.latest ||
    summary.measuredAt !== chosen.lastAt
  )
    return;
  const timestamp = localQueryTimestampKeyExpression('r.effective_at');
  const { rows } = await tx.execute(
    `SELECT r.id, r.payload_json
      FROM health_observations r
      WHERE ${timestamp} = ?
        AND lower(json_extract(r.payload_json, '$.concept')) IN ('body_mass', 'weight')
        AND json_extract(r.payload_json, '$.observationKind') = 'measurement'
        AND json_extract(r.payload_json, '$.value.kind') = 'quantity'
        AND json_extract(r.payload_json, '$.value.unit') = 'kg'
        AND json_type(r.payload_json, '$.value.amount') IN ('integer', 'real')
        AND (${quantitySensorSourceSql}) = ?
        AND ${currentEvidenceCondition('health_observation')}
        ${defaultQuantityObservationEvidence()}
      ORDER BY r.id LIMIT 1`,
    [localQueryTimestampKey(chosen.lastAt), series.source],
  );
  const row = rows[0];
  if (signal.aborted || !row || typeof row.payload_json !== 'string') return;
  const observation = HealthObservationSchema.parse(
    JSON.parse(row.payload_json),
  );
  if (
    observation.id !== row.id ||
    localQueryTimestampKey(observation.effectiveAt) !==
      localQueryTimestampKey(chosen.lastAt) ||
    observation.value.kind !== 'quantity' ||
    observation.value.amount !== chosen.latest ||
    observation.value.unit !== 'kg'
  )
    return;
  return {
    fact: {
      metric: 'body_mass' as const,
      statistic: 'selected_sensor_latest_daily_measurement' as const,
      date: chosen.date,
      unit: 'kg' as const,
      value: Number(formatCount.format(chosen.latest)),
    },
    // Private originals for retained dependency and reproof, never tool content.
    selectionWitness: preference.witness,
    sourceObservation: observation,
  };
}
