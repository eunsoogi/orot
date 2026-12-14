import { defaultQuantityObservationEvidence } from '../../healthEvidence/defaultObservationEvidence';
import type { OverviewComparisonMetric } from './selectedOverviewStepEvidence';
import { HealthObservationSchema } from '@orot/domain';
import {
  isCanonicalWorkoutDisplayRowSql,
  localQueryTimestampKey,
  localQueryTimestampKeyExpression,
  type SqlExecutor,
} from '@orot/storage';
import { currentEvidenceCondition } from '../../healthEvidence/evidenceCandidateScope';
import {
  pooledWorkoutDurationSeries,
  workoutDurationSqlAmount,
} from '../../healthkit/workoutDurationAggregation';
import { quantitySensorSourceSql } from '../../healthEvidence/healthContext/quantitySensorSourceSql';
import type {
  HealthContextDay,
  HealthQuantitySeries,
} from '../../healthEvidence/healthContext/types';

const limit = 4096;
const concepts = {
  steps: "'step_count'",
  heartRate: "'heart_rate'",
  bodyMass: "'body_mass', 'weight'",
  workouts: "'workout_duration'",
};

/** Exact selected series only. The enclosing read owns the same snapshot
 * for ranking and this constituent membership; mismatch refuses retention. */
export async function readOverviewStepDependents(
  tx: SqlExecutor,
  days: readonly HealthContextDay[],
  selected: HealthQuantitySeries,
  signal: AbortSignal,
  metric: OverviewComparisonMetric | 'heartRate',
) {
  const expected = selected.days.reduce((n, day) => n + day.samples, 0);
  if (signal.aborted || expected < 1 || expected > limit || days.length === 0)
    return;
  const pooledWorkout = metric === 'workouts';
  if (pooledWorkout && selected.source !== pooledWorkoutDurationSeries) return;
  const at = localQueryTimestampKeyExpression('r.effective_at');
  // Workout quantities follow the chart's broader kind predicate.
  const observationKind =
    metric === 'workouts'
      ? "NOT IN ('diagnosis', 'allergy', 'procedure')"
      : "= 'measurement'";
  // The widget admits every eligible workout ID, never records outside its two weeks.
  const sourceCondition = pooledWorkout
    ? `${workoutDurationSqlAmount("json_extract(r.payload_json, '$.value.amount')")} AND ${isCanonicalWorkoutDisplayRowSql('r.id', 'r.payload_json', 'r.effective_at')}`
    : `(${quantitySensorSourceSql}) = ?`;
  const { rows } = await tx.execute(
    `SELECT r.id, r.payload_json FROM health_observations r
      WHERE ${at} >= ? AND ${at} < ?
        AND lower(json_extract(r.payload_json, '$.concept')) IN (${concepts[metric]})
        AND json_extract(r.payload_json, '$.observationKind') ${observationKind}
        AND json_extract(r.payload_json, '$.value.kind') = 'quantity'
        AND json_type(r.payload_json, '$.value.amount') IN ('integer','real')
        AND json_extract(r.payload_json, '$.value.unit') = ?
        ${metric !== 'steps' ? defaultQuantityObservationEvidence() : ''}
        AND ${sourceCondition}
        AND ${currentEvidenceCondition('health_observation')}
      ORDER BY r.id ASC LIMIT ?`,
    [
      localQueryTimestampKey(days[0]!.fromInclusive),
      localQueryTimestampKey(days.at(-1)!.toExclusive),
      selected.unit,
      ...(pooledWorkout ? [] : [selected.source]),
      expected + 1,
    ],
  );
  if (rows.length !== expected || signal.aborted) return;
  const observations = rows.map(row => {
    if (typeof row.payload_json !== 'string')
      throw new Error('Overview source row malformed.');
    const parsed = HealthObservationSchema.parse(JSON.parse(row.payload_json));
    if (parsed.id !== row.id)
      throw new Error('Overview source identity disagrees.');
    return { kind: 'health_observation' as const, record: parsed };
  });
  return observations;
}
