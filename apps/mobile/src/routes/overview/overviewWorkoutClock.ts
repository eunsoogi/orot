import {
  localQueryTimestampKey,
  localQueryTimestampKeyExpression,
  type SqlExecutor,
} from '@orot/storage';
import { currentEvidenceCondition } from '../../healthEvidence/evidenceCandidateScope';
import { workoutDurationSqlAmount } from '../../healthkit/workoutDurationAggregation';

/** A possible local session or source/unit change can expire the display at
 * its effective start. The scoped canonical reader still decides inclusion,
 * alias deduplication, and the actual amount. No HealthKit workout query. */
export async function captureOverviewWorkoutClock(
  tx: SqlExecutor,
  now: Date,
  midnight: Date,
) {
  const at = localQueryTimestampKeyExpression('r.effective_at');
  const { rows } = await tx.execute(
    `SELECT r.effective_at FROM health_observations r
     WHERE ${currentEvidenceCondition('health_observation')}
       AND lower(json_extract(r.payload_json, '$.concept')) = 'workout_duration'
       AND json_extract(r.payload_json, '$.observationKind') NOT IN ('diagnosis', 'allergy', 'procedure')
       AND json_extract(r.payload_json, '$.value.kind') = 'quantity'
       AND json_type(r.payload_json, '$.value.amount') IN ('integer', 'real')
       AND ${workoutDurationSqlAmount("json_extract(r.payload_json, '$.value.amount')")}
       AND ${at} >= ? AND ${at} < ? ORDER BY ${at} LIMIT 1`,
    [
      localQueryTimestampKey(now.toISOString()),
      localQueryTimestampKey(midnight.toISOString()),
    ],
  );
  const value = rows[0]?.effective_at;
  if (typeof value !== 'string') return;
  const instant = Date.parse(value);
  if (Number.isFinite(instant) && instant >= now.getTime()) return instant + 1;
}
