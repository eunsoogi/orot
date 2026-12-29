import type { HealthContextTopic } from '../healthEvidence/healthContext/types';
import { localQueryTimestampKeyExpression } from '@orot/storage';
import {
  EMPTY_MEASUREMENTS_TOPIC,
  MEASUREMENT_TOPIC_PREFIX,
  normalizedMeasurementConceptSql,
} from './measurementPeriodTopic';
/** Build shared contributor predicates. Trigger callers omit topic and retain the
 * exact full expression; queries specialize without weakening the bound topic check.
 * No source verdict or database generation is cached by this pure SQL builder. */
export function healthPeriodDeletionGuards(
  topic?: HealthContextTopic,
  measurementScope: 'exact_topic' | 'per_kind' | 'any_measurement' = topic ===
  undefined
    ? 'per_kind'
    : 'exact_topic',
): Readonly<Record<string, string>> {
  const time = localQueryTimestampKeyExpression('OLD.effective_at');
  const symptom = localQueryTimestampKeyExpression(
    "coalesce(json_extract(OLD.payload_json, '$.startedAt'), OLD.effective_at)",
  );
  const end = localQueryTimestampKeyExpression(
    "json_extract(OLD.payload_json, '$.endedAt')",
  );
  const point = (at: string) => `${at} >= p.from_key AND ${at} < p.to_key`;
  const rawConcept = "json_extract(OLD.payload_json, '$.concept')";
  const concept = `lower(${rawConcept})`;
  const normalizedConcept = normalizedMeasurementConceptSql(rawConcept);
  const clinical =
    "json_extract(OLD.payload_json, '$.observationKind') NOT IN ('diagnosis', 'allergy', 'procedure')";
  const numeric =
    "json_extract(OLD.payload_json, '$.value.kind') = 'quantity' AND json_type(OLD.payload_json, '$.value.amount') IN ('integer', 'real') AND json_type(OLD.payload_json, '$.value.unit') = 'text'";
  const measurement =
    "json_extract(OLD.payload_json, '$.observationKind') = 'measurement'";
  const activity = `${concept} IN ('step_count', 'workout_duration')`;
  // Workout intervals also contribute to heart-rate context in measurement reports,
  // including intervals starting before the saved window. Do not reduce these to point membership.
  // Restrict workout overlap to heart_rate and legacy 'measurements' rows so
  // unrelated per-kind measurement answers stay open.
  const workoutOverlap = `${rawConcept} = 'workout_duration' AND ${time} < p.to_key AND ${end} > p.from_key AND ${end} > ${time}`;
  const anyMeasurement = `(p.topic = 'measurements' OR p.topic = '${EMPTY_MEASUREMENTS_TOPIC}' OR p.topic GLOB '${MEASUREMENT_TOPIC_PREFIX}*')`;
  const measurementTopic =
    measurementScope === 'any_measurement'
      ? anyMeasurement
      : `(p.topic = 'measurements' OR p.topic = '${MEASUREMENT_TOPIC_PREFIX}' || (${normalizedConcept}))`;
  const workoutMeasurementTopic =
    measurementScope === 'any_measurement'
      ? anyMeasurement
      : `p.topic IN ('measurements', '${MEASUREMENT_TOPIC_PREFIX}heart_rate')`;
  const topics: Record<string, string> = {
    measurements:
      measurementScope === 'exact_topic'
        ? `p.topic = 'measurements' AND (((${measurement}) AND (${numeric}) AND NOT (${activity}) AND ${point(time)}) OR (${workoutOverlap}))`
        : `((${measurementTopic}) AND (${measurement}) AND (${numeric}) AND NOT (${activity}) AND ${point(time)}) OR ((${workoutMeasurementTopic}) AND (${workoutOverlap}))`,
    activity: `p.topic = 'activity' AND (${measurement} OR ${concept} = 'workout_duration') AND (${numeric}) AND (${activity}) AND ${point(time)}`,
    sleep: `p.topic = 'sleep' AND ${rawConcept} IN ('HKCategoryTypeIdentifierSleepAnalysis', 'sleep') AND ${time} < p.to_key AND ${end} > p.from_key`,
  };
  const full = `${clinical} AND ((${topics.measurements}) OR (${topics.activity}) OR (${topics.sleep}))`;
  if (
    topic !== undefined &&
    !['measurements', 'activity', 'sleep', 'symptoms', 'medications'].includes(
      topic,
    )
  )
    throw new Error('Unknown topic');
  return {
    health_observations:
      topic !== undefined
        ? topics[topic]
          ? `${clinical} AND (${topics[topic]})`
          : '0'
        : full,
    medication_definitions: "p.topic = 'medications'",
    medication_assertions: "p.topic = 'medications'",
    dose_events: `p.topic = 'medications' AND ${point(time)}`,
    symptom_entries: `p.topic = 'symptoms' AND ${point(symptom)}`,
  };
}
