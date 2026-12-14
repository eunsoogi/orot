import { HealthObservationSchema } from '@orot/domain';
import {
  isCanonicalWorkoutDisplayRowSql,
  localQueryTimestampKey,
  localQueryTimestampKeyExpression,
  type SqlExecutor,
} from '@orot/storage';
import { currentEvidenceCondition } from '../../healthEvidence/evidenceCandidateScope';
import { defaultQuantityObservationEvidence } from '../../healthEvidence/defaultObservationEvidence';
import { readOverviewChartHealthContext } from '../../healthEvidence/healthContext/healthContextReport';
import { workoutDurationSqlAmount } from '../../healthkit/workoutDurationAggregation';
import { healthContextDays } from '../../healthEvidence/healthContext/window';
import { overviewMetricWindow } from './metricLoader';
import { selectOverviewQuantitySeries } from './metricProjection';
import { readOverviewPreferenceProof } from './selectedOverviewSnapshot';
import type { SelectedOverviewWorkoutDuration } from './selectedOverviewWorkoutDuration';

const maximumContributors = 128;

/** Complete contributor proof inside the same protected Overview snapshot.
 * A last workout or equal aggregate alone cannot authorize retained citations. */
export async function readSelectedOverviewWorkoutDurationEvidence(
  tx: SqlExecutor,
  now: Date,
  signal: AbortSignal,
) {
  if (signal.aborted) return;
  const { selection, witness } = await readOverviewPreferenceProof(tx);
  if (!witness || !selection.includes('workouts') || signal.aborted) return;

  const window = overviewMetricWindow(now);
  const report = await readOverviewChartHealthContext(tx, window);
  if (
    signal.aborted ||
    report.limitations.includes('quantity_sensor_series_limit_reached')
  )
    return;
  const series = selectOverviewQuantitySeries(
    report,
    'workouts',
    'workout_duration',
    'min',
  );
  const day = series?.days.at(-1);
  if (
    !series ||
    !day ||
    day.samples <= 0 ||
    day.samples > maximumContributors ||
    !Number.isFinite(day.sum) ||
    day.sum < 0
  )
    return;
  const covered = healthContextDays(window).find(
    interval => interval.date === day.date,
  );
  if (!covered) return;

  const at = localQueryTimestampKeyExpression('r.effective_at');
  // Same quantity predicates, half-open civil day as
  // the chart. Limit+1 is only a rejection detector, never a capped result.
  const { rows } = await tx.execute(
    `WITH exact AS MATERIALIZED (
      SELECT r.id, r.payload_json, ${at} AS at_key,
             json_extract(r.payload_json, '$.value.amount') AS amount
      FROM health_observations r
      WHERE ${at} >= ? AND ${at} < ?
        AND lower(json_extract(r.payload_json, '$.concept')) = 'workout_duration'
        AND json_extract(r.payload_json, '$.observationKind') NOT IN ('diagnosis', 'allergy', 'procedure')
        AND json_extract(r.payload_json, '$.value.kind') = 'quantity'
        AND json_extract(r.payload_json, '$.value.unit') = 'min'
        AND json_type(r.payload_json, '$.value.amount') IN ('integer', 'real')
        AND ${workoutDurationSqlAmount("json_extract(r.payload_json, '$.value.amount')")}
        AND ${isCanonicalWorkoutDisplayRowSql('r.id', 'r.payload_json', 'r.effective_at')}
        AND ${currentEvidenceCondition('health_observation')}
        ${defaultQuantityObservationEvidence()}
      ORDER BY at_key DESC, r.id
      LIMIT ?
    ), proof AS (
      SELECT sum(amount ORDER BY at_key DESC, id) AS total FROM exact
    )
    SELECT id, payload_json, at_key, amount, total
    FROM exact CROSS JOIN proof ORDER BY at_key DESC, id`,
    [
      localQueryTimestampKey(covered.fromInclusive),
      localQueryTimestampKey(covered.toExclusive),
      maximumContributors + 1,
    ],
  );
  if (
    signal.aborted ||
    rows.length !== day.samples ||
    rows[0]?.total !== day.sum ||
    rows[0]?.at_key !== localQueryTimestampKey(day.lastAt) ||
    rows.at(-1)?.at_key !== localQueryTimestampKey(day.firstAt)
  )
    return;

  const dependencies = [];
  for (const row of rows) {
    if (typeof row.payload_json !== 'string') return;
    const parsed = HealthObservationSchema.safeParse(
      JSON.parse(row.payload_json),
    );
    if (!parsed.success) return;
    const record = parsed.data;
    if (
      record.id !== row.id ||
      localQueryTimestampKey(record.effectiveAt) !== row.at_key ||
      record.value.kind !== 'quantity' ||
      record.value.unit !== 'min' ||
      record.value.amount !== row.amount
    )
      return;
    dependencies.push({ kind: 'health_observation' as const, record });
  }
  const fact: SelectedOverviewWorkoutDuration = {
    metric: 'workout_duration',
    statistic: 'all_sources_daily_sum',
    date: day.date,
    unit: 'min',
    value: Math.round(day.sum),
  };
  return { fact, selectionWitness: witness, dependencies };
}
