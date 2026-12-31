import {
  localQueryTimestampKey,
  localQueryTimestampKeyExpression,
  type SqlExecutor,
} from '@orot/storage';
import { currentEvidenceCondition } from '../../healthEvidence/evidenceCandidateScope';
import { healthObservationIntervals } from '../../healthEvidence/healthContext/healthContextCoveringIndexes';
import { workoutDurationSqlAmount } from '../../healthkit/workoutDurationAggregation';
import { overviewAsleepIntervalCondition } from './overviewAsleepInterval';
import type { overviewMetricWindow } from './overviewMetricWindow';

export async function readOverviewMetricSourceNames(
  tx: SqlExecutor,
  window: ReturnType<typeof overviewMetricWindow>,
  scope: 'sleep' | 'bodyMass' | 'workouts' | undefined,
) {
  const sourceFields = `lower(json_extract(r.payload_json, '$.concept')) AS concept,
    json_extract(r.payload_json, '$.value.unit') AS unit,
    COALESCE(json_extract(r.payload_json, '$.provenance.source.sourceIdentifier'), json_extract(r.payload_json, '$.provenance.origin')) || ':' ||
      COALESCE(json_extract(r.payload_json, '$.provenance.source.productType'), json_extract(r.payload_json, '$.provenance.source.device.model'), '') AS sensor,
    json_extract(r.payload_json, '$.provenance.source.sourceName') AS name,
    json_extract(r.payload_json, '$.provenance.source.sourceIdentifier') AS identifier`;
  const at = localQueryTimestampKeyExpression('r.effective_at');
  const end = localQueryTimestampKeyExpression(
    "json_extract(r.payload_json, '$.endedAt')",
  );
  const current = currentEvidenceCondition('health_observation');
  const scopedQuantity =
    scope === 'bodyMass'
      ? "json_extract(r.payload_json, '$.concept') IN ('body_mass', 'weight')"
      : scope === 'workouts'
        ? `json_extract(r.payload_json, '$.concept') = 'workout_duration'
           AND json_extract(r.payload_json, '$.observationKind') NOT IN ('diagnosis', 'allergy', 'procedure')
           AND ${workoutDurationSqlAmount("json_extract(r.payload_json, '$.value.amount')")}`
        : undefined;
  if (scopedQuantity)
    return tx.execute(
      `SELECT DISTINCT ${sourceFields}, NULL AS measured_at
       FROM health_observations r WHERE ${current}
        AND ${scopedQuantity}
        AND ${at} >= ? AND ${at} < ?
        AND json_extract(r.payload_json, '$.value.kind') = 'quantity'
        AND json_type(r.payload_json, '$.value.amount') IN ('integer', 'real')`,
      [
        localQueryTimestampKey(window.fromInclusive),
        localQueryTimestampKey(window.toExclusive),
      ],
    );
  const sleepOnly = scope === 'sleep';
  const observations = await healthObservationIntervals(tx);
  return tx.execute(
    `SELECT * FROM (
    WITH ${
      sleepOnly
        ? ''
        : `quantity_sources AS (
      SELECT DISTINCT ${sourceFields}
      FROM ${observations} WHERE ${current}
        AND json_extract(r.payload_json, '$.concept') IN ('heart_rate', 'body_mass', 'weight', 'step_count', 'workout_duration')
        AND ${at} >= ? AND ${at} < ?
        AND json_extract(r.payload_json, '$.value.kind') = 'quantity'
        AND (json_extract(r.payload_json, '$.concept') <> 'heart_rate'
          OR json_extract(r.payload_json, '$.observationKind') = 'measurement')
        AND json_type(r.payload_json, '$.value.amount') IN ('integer', 'real')
        AND (
          lower(json_extract(r.payload_json, '$.concept')) <> 'workout_duration' OR
          (json_extract(r.payload_json, '$.observationKind') NOT IN ('diagnosis', 'allergy', 'procedure')
            AND ${workoutDurationSqlAmount("json_extract(r.payload_json, '$.value.amount')")})
        )
    ),`
    } sleep_candidates AS (
      SELECT ${sourceFields}, r.effective_at AS measured_at, ${at} AS at_key
      FROM ${observations} WHERE ${at} < ? AND ${end} > ?
        AND ${current}
        AND ${overviewAsleepIntervalCondition}
    ), ranked_sleep AS (
      SELECT *, row_number() OVER (PARTITION BY concept, unit, sensor, name, identifier ORDER BY at_key DESC) AS rank
      FROM sleep_candidates
    )
    SELECT concept, unit, sensor, name, identifier, measured_at FROM ranked_sleep WHERE rank = 1
    ${sleepOnly ? '' : 'UNION ALL SELECT concept, unit, sensor, name, identifier, NULL AS measured_at FROM quantity_sources'})`,
    [
      ...(sleepOnly
        ? []
        : [
            localQueryTimestampKey(window.fromInclusive),
            localQueryTimestampKey(window.toExclusive),
          ]),
      localQueryTimestampKey(window.toExclusive),
      localQueryTimestampKey(window.fromInclusive),
    ],
  );
}
