import {
  pooledWorkoutDurationSeries,
  workoutDurationConcept,
  workoutDurationSqlAmount,
  workoutDurationUnit,
} from '../../healthkit/workoutDurationAggregation';
import { overviewObservationMemberSql } from '../overviewObservationMembers';
import { provenDayJoin } from './quantityDaySchema';
import { quantitySensorSourceSql } from './quantitySensorSourceSql';
import { defaultQuantityObservationEvidence } from '../defaultObservationEvidence';
import { healthContextCalendarSql } from './calendarSql';
import {
  isCanonicalWorkoutDisplayRowSql,
  localQueryTimestampKeyExpression,
} from '@orot/storage';
import { currentEvidenceCondition } from '../evidenceCandidateScope';
import {
  healthPatternPointFilter,
  healthQuantityFamilyFilter,
  type HealthQuantityFamily,
} from './healthPatternPointFilter';
export type { HealthQuantityFamily } from './healthPatternPointFilter';

/** The bound statement pieces shared by the raw read and the stored daily
 * totals. Stored days run this exact daily calculation on their own days. */
export function healthQuantityDailySql(
  family: HealthQuantityFamily,
  withCutoff: boolean,
  indexedLatest = false,
  presentation?: 'overviewCharts' | 'overview-display',
  mode: 'raw' | 'read' | 'fill' = 'raw',
  selectedParameter?: number,
  rows = 'health_observations r',
) {
  if (
    selectedParameter !== undefined &&
    (mode !== 'raw' || indexedLatest || presentation)
  )
    throw new Error(
      'Selected pattern points require the exact unpooled evidence path.',
    );
  if (
    (family === 'overview-body-mass' ||
      family === 'overview-workouts' ||
      family === 'overview-steps') &&
    (mode !== 'raw' || presentation !== 'overview-display' || indexedLatest)
  )
    throw new Error(
      'Selected display scope requires its raw chart projection.',
    );
  const reading = mode === 'read';
  const filling = mode === 'fill';
  const dailyName = reading ? 'raw_daily' : 'daily';
  const at = localQueryTimestampKeyExpression('r.effective_at');
  const ingestion = localQueryTimestampKeyExpression('r.ingested_at');
  const ingestionFilter = withCutoff ? `AND ${ingestion} <= ?4` : '';
  // The schema distinguishes numeric measurements from narrative clinical facts.
  // Do not silently omit a valid metric merely because its name is not a UI preset.
  const concept = "lower(json_extract(r.payload_json, '$.concept'))";
  const activity = (column: string) =>
    `${column} IN ('step_count', 'workout_duration')`;
  const familyFilter = healthQuantityFamilyFilter(
    family,
    concept,
    activity(concept),
  );
  const normalizedConcept = `CASE ${concept}
            WHEN 'blood_pressure_systolic' THEN 'blood pressure systolic'
            WHEN 'blood_pressure_diastolic' THEN 'blood pressure diastolic'
            WHEN 'weight' THEN 'body_mass'
            ELSE ${concept} END`;
  const unit = "json_extract(r.payload_json, '$.value.unit')";
  const amount = "json_extract(r.payload_json, '$.value.amount')";
  const pointFilter =
    selectedParameter === undefined
      ? ''
      : healthPatternPointFilter(selectedParameter, normalizedConcept, unit);
  // Retain exact protected report cohorts. Display alone pools ordinary heart samples.
  const poolWorkoutDuration = presentation !== undefined;
  const workout = `${concept} = '${workoutDurationConcept}'`;
  const sensor = poolWorkoutDuration
    ? `CASE WHEN ${workout} THEN '${pooledWorkoutDurationSeries}'
       ${presentation === 'overview-display' ? `WHEN ${concept} = 'heart_rate' AND ${unit} = 'count/min' THEN 'ordinary-heart-rate-display'` : ''}
       ELSE (${quantitySensorSourceSql}) END`
    : quantitySensorSourceSql;
  const workoutFilter = poolWorkoutDuration
    ? `AND (NOT (${workout}) OR (${unit} = '${workoutDurationUnit}' AND ${workoutDurationSqlAmount(amount)} AND ${isCanonicalWorkoutDisplayRowSql('r.id', 'r.payload_json', 'r.effective_at')}))`
    : '';
  const kind = "json_extract(r.payload_json, '$.observationKind')";
  // A measurements-only history read already excludes workout_duration.
  // There, the equivalent kind equality also rejects the clinical kinds.
  const admittedKind =
    indexedLatest && family === 'measurements'
      ? `${kind} = 'measurement'`
      : `${kind} NOT IN ('diagnosis', 'allergy', 'procedure')
          AND (${kind} = 'measurement' OR ${concept} = 'workout_duration')`;
  // The activity family can only contain steps and workout duration, never these derived metrics.
  const derivedExclusion =
    family === 'activity' ? '' : defaultQuantityObservationEvidence();
  const admitted = `${admittedKind}
          ${familyFilter}
          ${workoutFilter}
          AND ${currentEvidenceCondition('health_observation')}
          ${derivedExclusion}
          AND json_extract(r.payload_json, '$.value.kind') = 'quantity'
          AND json_type(r.payload_json, '$.value.amount') IN ('integer', 'real')
          AND json_type(r.payload_json, '$.value.unit') = 'text'`;
  // Match the exact selected-widget contributor proof without sorting other metrics.
  const rankedSum = poolWorkoutDuration
    ? `coalesce(sum(amount ORDER BY at_key DESC, id) FILTER (WHERE concept = '${workoutDurationConcept}'), sum(amount))`
    : 'sum(amount)';
  const captureMembers =
    presentation === 'overview-display' && !indexedLatest && mode === 'raw';
  const comparisonQuantity = `((${normalizedConcept}) = 'body_mass' AND ${unit} = 'kg')
    OR ((${normalizedConcept}) = 'heart_rate' AND ${unit} = 'count/min')
    OR ((${normalizedConcept}) = '${workoutDurationConcept}' AND ${unit} = '${workoutDurationUnit}')`;
  const rankedDaily = `dated AS (
        SELECT id, at, at_key, concept, unit, amount, sensor, date${filling ? ', ingested_key' : ''}${captureMembers ? ', source_member' : ''} FROM observations
      ), ranked AS (
        SELECT d.*, row_number() OVER (
          PARTITION BY d.date, d.concept, d.unit, d.sensor ORDER BY d.at_key DESC, d.id
        ) AS newest FROM dated d
      ), ${dailyName} AS MATERIALIZED (
        SELECT date, concept, unit, sensor, count(*) AS samples,
          min(amount) AS minimum, max(amount) AS maximum, avg(amount) AS mean,
          ${rankedSum} AS total, max(CASE WHEN newest = 1 THEN amount END) AS latest,
          min(CASE WHEN newest = 1 THEN at END) AS last_at,
          ${filling ? 'max(ingested_key) AS newest_ingested_key,' : ''}${selectedParameter === undefined ? '' : '\n          CASE WHEN count(*) = 1 THEN min(id) END AS record_id,'}
          ${captureMembers ? 'json_group_array(source_member ORDER BY id) FILTER (WHERE source_member IS NOT NULL) AS source_members,' : ''}
          min(at_key || hex(id) || '"' || at) AS first_row
        FROM ranked GROUP BY date, concept, unit, sensor
      )`;
  // SUM and AVG use the same SQLite accumulator. Keep its original newest-first
  // input order, then seek only the last sample for each finished daily group.
  const indexedDaily = `totals AS (
        SELECT date, concept, unit, sensor, count(*) AS samples,
          min(amount) AS minimum, max(amount) AS maximum,
          sum(amount ORDER BY at_key DESC, id) AS total,
          max(at_key) AS last_key,
          min(at_key || hex(id) || '"' || at) AS first_row
        FROM observations GROUP BY date, concept, unit, sensor
      ), picked AS MATERIALIZED (
        SELECT t.*, (SELECT r.id FROM health_observations r
          WHERE ${at} = t.last_key AND (${normalizedConcept}) = t.concept
            AND ${unit} = t.unit AND (${sensor}) = t.sensor
            AND ${admitted} ${ingestionFilter}
          ORDER BY r.id LIMIT 1) AS last_id
        FROM totals t
      ), ${dailyName} AS MATERIALIZED (
        SELECT d.*, CAST(d.total AS REAL) / d.samples AS mean,
          ${amount} AS latest, r.effective_at AS last_at
        FROM picked d JOIN health_observations r ON r.id = d.last_id
      )`;
  // Decide coverage and consume it in the same SQLite statement. Only
  // uncovered dates enter the outer loop that seeks into raw observations.
  // ?1 is the calendar, ?2 and ?3 its limits, ?4 the cutoff. The scalar
  // catalog check uses ?8 once per statement, including for a warm reader.
  const coverage = reading
    ? `checked_days AS MATERIALIZED (
        SELECT d.*, m.date AS stored_date FROM days d ${provenDayJoin('?5', '?8')}
          AND (?4 IS NULL OR m.newest_ingested_key <= ?4)
          AND d.date IS NOT ?6 AND d.date IS NOT ?7
      ), missing_days AS MATERIALIZED (
        SELECT * FROM checked_days WHERE stored_date IS NULL
      ),`
    : '';
  const ctes = `days(date, from_key, to_key) AS (${healthContextCalendarSql}),
      ${coverage}
      observations AS MATERIALIZED (
        SELECT d.date, r.id, r.effective_at AS at, ${at} AS at_key,
          ${normalizedConcept} AS concept, ${unit} AS unit, ${amount} AS amount,
          ${sensor} AS sensor${filling ? `, ${ingestion} AS ingested_key` : ''}${captureMembers ? `, CASE WHEN ${comparisonQuantity} THEN ${overviewObservationMemberSql} END AS source_member` : ''}
        FROM ${reading ? 'missing_days' : 'days'} d CROSS JOIN ${rows}
        WHERE ${at} >= d.from_key AND ${at} < d.to_key
          AND ${at} >= ?2 AND ${at} < ?3 AND ${admitted} ${ingestionFilter}${pointFilter ? ` ${pointFilter}` : ''}
      ), ${indexedLatest ? indexedDaily : rankedDaily}`;
  if (!reading) return ctes;

  // Every group belongs to exactly one family. Filter before sensor ranking
  // so measurements alone and combined calls preserve the original order.
  const filter =
    family === 'all'
      ? ''
      : `WHERE ${family === 'activity' ? '' : 'NOT '} (${activity('t.concept')})`;
  return `${ctes}, daily AS MATERIALIZED (
      SELECT date, concept, unit, sensor, samples, minimum, maximum, mean,
        total, latest, last_at, substr(first_row, instr(first_row, '"') + 1) AS first_at
      FROM raw_daily
      UNION ALL
      SELECT t.date, t.concept, t.unit, t.sensor, t.samples, t.minimum,
        t.maximum, t.mean, t.total, t.latest, t.last_at, t.first_at
      FROM checked_days d CROSS JOIN health_quantity_day_totals t
        ON t.date = d.stored_date ${filter}
    )`;
}
