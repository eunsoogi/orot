import { localQueryTimestampKeyExpression } from '@orot/storage';
import { defaultQuantityObservationEvidence } from '../defaultObservationEvidence';
import { currentEvidenceCondition } from '../evidenceCandidateScope';
import { quantitySensorSourceSql } from './quantitySensorSourceSql';

const atExpr = localQueryTimestampKeyExpression('r.effective_at');
const endExpr = localQueryTimestampKeyExpression(
  "json_extract(r.payload_json, '$.endedAt')",
);
const ingestionExpr = localQueryTimestampKeyExpression('r.ingested_at');
const conceptExpr = "lower(json_extract(r.payload_json, '$.concept'))";
const normalizedConceptExpr = `CASE ${conceptExpr}
  WHEN 'blood_pressure_systolic' THEN 'blood pressure systolic'
  WHEN 'blood_pressure_diastolic' THEN 'blood pressure diastolic'
  WHEN 'weight' THEN 'body_mass'
  ELSE ${conceptExpr} END`;
const unitExpr = "json_extract(r.payload_json, '$.value.unit')";
const amountExpr = "json_extract(r.payload_json, '$.value.amount')";
const kindExpr = "json_extract(r.payload_json, '$.observationKind')";
const admittedKindExpr = `${kindExpr} NOT IN ('diagnosis', 'allergy', 'procedure')
  AND (${kindExpr} = 'measurement' OR ${conceptExpr} = 'workout_duration')`;
const activityExpr = `${conceptExpr} IN ('step_count', 'workout_duration')`;
const derivedExclusionExpr = defaultQuantityObservationEvidence();
const currentEvidenceExpr = currentEvidenceCondition('health_observation');

/** Batched daily quantity aggregation across many windows in one SQL statement.
 * Matches `readHealthQuantityContext` admission, ranking, and tie-break rules. */
export const batchedQuantityPeriodSql = `SELECT * FROM (
  WITH req_days AS MATERIALIZED (
    SELECT
      CAST(json_extract(value, '$[0]') AS INTEGER) AS req_id,
      json_extract(value, '$[1]') AS family,
      json_extract(value, '$[2]') AS win_from,
      json_extract(value, '$[3]') AS win_to,
      json_extract(value, '$[4]') AS cutoff,
      json_extract(value, '$[5]') AS date,
      json_extract(value, '$[6]') AS from_key,
      json_extract(value, '$[7]') AS to_key
    FROM json_each(?1)
  ), observations AS (
    SELECT d.req_id, d.date, r.id, r.effective_at AS at,
      ${atExpr} AS at_key,
      ${normalizedConceptExpr} AS concept,
      ${unitExpr} AS unit,
      ${amountExpr} AS amount,
      (${quantitySensorSourceSql}) AS sensor
    FROM req_days d CROSS JOIN health_observations r
    WHERE ${atExpr} >= d.from_key AND ${atExpr} < d.to_key
      AND ${atExpr} >= d.win_from AND ${atExpr} < d.win_to
      AND (d.cutoff IS NULL OR ${ingestionExpr} <= d.cutoff)
      AND ${admittedKindExpr}
      AND ((d.family = 'activity' AND ${activityExpr})
        OR (d.family = 'measurements' AND NOT (${activityExpr}) ${derivedExclusionExpr}))
      AND ${currentEvidenceExpr}
      AND json_extract(r.payload_json, '$.value.kind') = 'quantity'
      AND json_type(r.payload_json, '$.value.amount') IN ('integer', 'real')
      AND json_type(r.payload_json, '$.value.unit') = 'text'
  ), ranked AS (
    SELECT o.*, row_number() OVER (
      PARTITION BY o.req_id, o.date, o.concept, o.unit, o.sensor ORDER BY o.at_key DESC, o.id
    ) AS newest FROM observations o
  ), daily AS MATERIALIZED (
    SELECT req_id, date, concept, unit, sensor, count(*) AS samples,
      min(amount) AS minimum, max(amount) AS maximum, avg(amount) AS mean,
      sum(amount) AS total, max(CASE WHEN newest = 1 THEN amount END) AS latest,
      min(CASE WHEN newest = 1 THEN at END) AS last_at,
      min(at_key || hex(id) || '"' || at) AS first_row
    FROM ranked GROUP BY req_id, date, concept, unit, sensor
  ), sensor_counts AS (
    SELECT req_id, concept, unit, sensor, sum(samples) AS n,
      row_number() OVER (PARTITION BY req_id, concept, unit ORDER BY sum(samples) DESC, sensor) AS preference
    FROM daily GROUP BY req_id, concept, unit, sensor
  ), selected AS (
    SELECT req_id, concept, unit, sensor, row_number() OVER (
      PARTITION BY req_id ORDER BY preference, CASE concept
        WHEN 'blood pressure systolic' THEN 0 WHEN 'blood pressure diastolic' THEN 1
        WHEN 'heart_rate' THEN 2 WHEN 'body_mass' THEN 3 WHEN 'step_count' THEN 4 ELSE 5 END,
      concept, unit, sensor
    ) AS selected_rank FROM sensor_counts
  )
  SELECT d.req_id, d.date, d.concept, d.unit, d.sensor, d.samples,
    d.minimum, d.maximum, d.mean, d.total, d.latest, d.last_at,
    substr(d.first_row, instr(d.first_row, '"') + 1) AS first_at, s.selected_rank
  FROM daily d JOIN selected s USING (req_id, concept, unit, sensor)
  ORDER BY d.req_id, s.selected_rank, d.date
)`;

/** Batched heart-rate workout-overlap classification across many windows in one
 * SQL statement. Matches `addHeartRateActivityContext` timeline classification. */
export const batchedHeartActivityPeriodSql = `SELECT * FROM (
  WITH req_windows AS MATERIALIZED (
    SELECT
      CAST(json_extract(value, '$[0]') AS INTEGER) AS req_id,
      json_extract(value, '$[1]') AS win_from,
      json_extract(value, '$[2]') AS win_to,
      json_extract(value, '$[3]') AS cutoff
    FROM json_each(?1)
  ), req_days AS MATERIALIZED (
    SELECT
      CAST(json_extract(value, '$[0]') AS INTEGER) AS req_id,
      json_extract(value, '$[1]') AS win_from,
      json_extract(value, '$[2]') AS win_to,
      json_extract(value, '$[3]') AS cutoff,
      json_extract(value, '$[4]') AS date,
      json_extract(value, '$[5]') AS from_key,
      json_extract(value, '$[6]') AS to_key
    FROM json_each(?2)
  ), workouts AS MATERIALIZED (
    SELECT w.req_id, ${atExpr} AS start_key, ${endExpr} AS end_key
    FROM req_windows w CROSS JOIN health_observations r
    WHERE ${kindExpr} NOT IN ('diagnosis', 'allergy', 'procedure')
      AND json_extract(r.payload_json, '$.concept') = 'workout_duration'
      AND ${currentEvidenceExpr}
      AND ${atExpr} < w.win_to AND ${endExpr} > w.win_from AND ${endExpr} > ${atExpr}
      AND (w.cutoff IS NULL OR ${ingestionExpr} <= w.cutoff)
  ), heart AS NOT MATERIALIZED (
    SELECT d.req_id, d.win_to, ${atExpr} AS start_key, ${endExpr} AS end_key,
      ${unitExpr} AS unit, ${amountExpr} AS amount,
      (${quantitySensorSourceSql}) AS sensor,
      d.date AS date
    FROM req_days d CROSS JOIN health_observations r
    WHERE ${kindExpr} NOT IN ('diagnosis', 'allergy', 'procedure')
      AND json_extract(r.payload_json, '$.concept') = 'heart_rate'
      AND ${currentEvidenceExpr}
      AND ${atExpr} >= d.from_key AND ${atExpr} < d.to_key
      AND ${atExpr} >= d.win_from AND ${atExpr} < d.win_to
      AND (d.cutoff IS NULL OR ${ingestionExpr} <= d.cutoff)
      AND json_extract(r.payload_json, '$.value.kind') = 'quantity'
      AND json_type(r.payload_json, '$.value.amount') IN ('integer', 'real')
      AND json_type(r.payload_json, '$.value.unit') = 'text'
  ), events AS (
    SELECT h.req_id, h.win_to, h.start_key, h.end_key, h.unit, h.amount, h.sensor, h.date,
      CASE WHEN h.end_key > h.start_key THEN h.end_key ELSE h.start_key END AS event_key,
      CASE WHEN h.end_key > h.start_key THEN 0 ELSE 2 END AS event_order,
      NULL AS workout_end
    FROM heart h WHERE EXISTS (SELECT 1 FROM workouts w WHERE w.req_id = h.req_id)
    UNION ALL
    SELECT w.req_id, NULL, NULL, NULL, NULL, NULL, NULL, NULL, w.start_key, 1, w.end_key
    FROM workouts w
  ), timeline AS (
    SELECT req_id, win_to, start_key, end_key, unit, amount, sensor, date, event_order,
      max(workout_end) OVER (
        PARTITION BY req_id ORDER BY event_key, event_order ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
      ) AS latest_workout_end
    FROM events
  ), classified AS (
    SELECT h.req_id, h.date, h.unit, h.sensor, h.amount,
      CASE WHEN h.end_key IS NULL OR h.end_key < h.start_key OR h.end_key > h.win_to THEN 'unknown'
      WHEN latest_workout_end > h.start_key THEN 'workout_overlap'
      ELSE 'no_recorded_workout_overlap' END AS context
    FROM timeline h WHERE event_order != 1
    UNION ALL
    SELECT h.req_id, h.date, h.unit, h.sensor, h.amount, 'unknown'
    FROM heart h WHERE NOT EXISTS (SELECT 1 FROM workouts w WHERE w.req_id = h.req_id)
  )
  SELECT req_id, date, unit, sensor, context, count(*) AS samples,
    min(amount) AS minimum, max(amount) AS maximum
  FROM classified GROUP BY req_id, date, unit, sensor, context
)`;
