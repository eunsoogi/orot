import { localQueryTimestampKeyExpression } from '@orot/storage';
import { currentEvidenceCondition } from '../evidenceCandidateScope';

const at = localQueryTimestampKeyExpression('r.effective_at');
const end = localQueryTimestampKeyExpression(
  "json_extract(r.payload_json, '$.endedAt')",
);
const ingestion = localQueryTimestampKeyExpression('r.ingested_at');
/** Newest ingestion among admitted workouts, for the fill's cutoff proof. */
export const workoutIngestionKey = `max(${ingestion})`;

/** The one admission rule for heart-rate overlap. The raw read, the daily
 * fill and the fill's ingestion proof must admit exactly the same workouts
 * and heart samples, so all of them build their SQL here. Bounds are SQL
 * expressions: a bound parameter for a request, a column or subquery for a
 * stored day. `cutoff` admits only rows ingested at or before that key. The
 * raw read's text is unchanged, so its plans and differential oracles hold. */
export function admittedWorkoutsSql(
  startBefore: string,
  endAfter: string,
  cutoff?: string,
  columns = `${at} AS start_key, ${end} AS end_key`,
) {
  return `
      SELECT ${columns}
      FROM health_observations r
      WHERE json_extract(r.payload_json, '$.observationKind') NOT IN ('diagnosis', 'allergy', 'procedure')
        AND json_extract(r.payload_json, '$.concept') = 'workout_duration'
        AND ${currentEvidenceCondition('health_observation')}
        AND ${at} < ${startBefore} AND ${end} > ${endAfter} AND ${end} > ${at} ${cutoff ? `AND ${ingestion} <= ${cutoff}` : ''}
    `;
}

/** Heart samples of each local day in `days`, also limited to the request's
 * own half-open period. Samples keep their original start day. Only the
 * fill needs each sample's ingestion key; requests skip that expression.
 * A request with stored dates reads only its `missing_days`. */
export function admittedHeartSql(
  from: string,
  to: string,
  cutoff?: string,
  withIngestion = false,
  days = 'days',
  withMemberId = false,
) {
  return `
      SELECT ${at} AS start_key, ${end} AS end_key,
        json_extract(r.payload_json, '$.value.unit') AS unit,
        json_extract(r.payload_json, '$.value.amount') AS amount,
        COALESCE(json_extract(r.payload_json, '$.provenance.source.sourceIdentifier'),
          json_extract(r.payload_json, '$.provenance.origin')) || ':' ||
        COALESCE(json_extract(r.payload_json, '$.provenance.source.productType'),
          json_extract(r.payload_json, '$.provenance.source.device.model'), '') AS sensor, d.date AS date${withIngestion ? `, ${ingestion} AS ingested_key` : ''}${withMemberId ? ', r.id AS member_id' : ''}
      FROM ${days} d CROSS JOIN health_observations r
      WHERE json_extract(r.payload_json, '$.observationKind') NOT IN ('diagnosis', 'allergy', 'procedure')
        AND json_extract(r.payload_json, '$.concept') = 'heart_rate'
        AND ${currentEvidenceCondition('health_observation')}
        AND ${at} >= d.from_key AND ${at} < d.to_key AND ${at} >= ${from} AND ${at} < ${to} ${cutoff ? `AND ${ingestion} <= ${cutoff}` : ''}
        AND json_extract(r.payload_json, '$.value.kind') = 'quantity'
        AND json_type(r.payload_json, '$.value.amount') IN ('integer', 'real')
        AND json_type(r.payload_json, '$.value.unit') = 'text'
    `;
}

/** Sort heart samples into one timeline with the admitted workouts and keep
 * the maximum workout end seen so far. At a shared instant, interval ends
 * sort before workout starts and point samples after them: [start, end)
 * intervals exclude an adjacent workout, while points include a workout's
 * start. The request (`fill` false) sends heart rows through the timeline
 * only when the period admits a workout, and a sample that ends after the
 * period end (the next bound value) stays unknown. The fill classifies as if
 * a workout were admitted, leaves the period end to the reader, and keeps
 * each sample's end and ingestion for its marker proof. */
export function heartTimelineSql(fill: boolean) {
  return `events AS (
      SELECT h.*, CASE WHEN h.end_key > h.start_key THEN h.end_key ELSE h.start_key END AS event_key,
        CASE WHEN h.end_key > h.start_key THEN 0 ELSE 2 END AS event_order,
        NULL AS workout_end FROM heart h${fill ? '' : ' WHERE EXISTS (SELECT 1 FROM workouts)'}
      UNION ALL
      SELECT NULL, NULL, NULL, NULL, NULL, NULL,${fill ? ' NULL,' : ''} start_key, 1, end_key FROM workouts
    ), timeline AS (
      SELECT start_key, end_key, unit, amount, sensor, date${fill ? ', ingested_key' : ''}, event_order, max(workout_end) OVER (
        ORDER BY event_key, event_order ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
      ) AS latest_workout_end FROM events e
    ), classified AS (
      SELECT h.date, h.unit, h.sensor, h.amount${fill ? ', h.end_key, h.ingested_key' : ''},
        CASE WHEN h.end_key IS NULL OR h.end_key < h.start_key${fill ? '' : ' OR h.end_key > ?'} THEN 'unknown'
        WHEN latest_workout_end > h.start_key THEN 'workout_overlap'
        ELSE 'no_recorded_workout_overlap' END AS context
      FROM timeline h WHERE event_order != 1`;
}
