import type { HealthContextScope } from '../healthEvidence/healthContext/scope';
import type {
  HealthContextHeartRateCategory,
  HealthContextReport,
  HealthContextTopic,
} from '../healthEvidence/healthContext/types';

/** Stored topic prefix for per-kind measurement period invalidation rows. */
export const MEASUREMENT_TOPIC_PREFIX = 'measurement:';

/** Non-colliding topic stored when a generic measurements read returned no
 * quantity series in its window, keeping [from_key, to_key) for window readers
 * without closing on edits of unused kinds or newly added records. */
export const EMPTY_MEASUREMENTS_TOPIC = 'measurements:empty';

const typedHeartRateConcept: Record<HealthContextHeartRateCategory, string> = {
  ordinary_average: 'heart_rate',
  resting_heart_rate: 'resting_heart_rate',
  walking_heart_rate_average: 'walking_heart_rate_average',
  workout_heart_rate: 'heart_rate',
};

/** Lower-case text exactly as SQLite `lower()` does: ASCII letters only. The
 * triggers compare topics in SQL, so `toLowerCase()` would store a name such as
 * `Γ-GTP` under a topic that no trigger finds. */
export function sqliteLower(text: string): string {
  return text.replace(/[A-Z]/g, letter => letter.toLowerCase());
}

/** Normalize a measurement concept to match `quantityDailySql` canonical names.
 * Like SQLite `trim()`, this removes outer spaces and no other whitespace. */
export function normalizeMeasurementConcept(concept: string): string {
  const lower = sqliteLower(concept.replace(/^ +| +$/g, ''));
  if (lower === 'weight') return 'body_mass';
  if (lower === 'blood_pressure_systolic') return 'blood pressure systolic';
  if (lower === 'blood_pressure_diastolic') return 'blood pressure diastolic';
  return lower;
}

/** SQLite expression that normalizes a raw concept string to match
 * `normalizeMeasurementConcept` and `quantityDailySql`. */
export function normalizedMeasurementConceptSql(rawConcept: string): string {
  const lower = `lower(trim(${rawConcept}))`;
  return `CASE ${lower}
    WHEN 'blood_pressure_systolic' THEN 'blood pressure systolic'
    WHEN 'blood_pressure_diastolic' THEN 'blood pressure diastolic'
    WHEN 'weight' THEN 'body_mass'
    ELSE ${lower} END`;
}

/** Extract the sorted distinct normalized measurement kinds actually used by a
 * `measurements` period report. Non-measurement topics return `undefined`. */
export function measurementKindsFromReport(
  scope: HealthContextScope,
  report: HealthContextReport,
): readonly string[] | undefined {
  if (scope.topic !== 'measurements') return undefined;
  if (scope.window.typedHeartRateCategory !== undefined) {
    return [typedHeartRateConcept[scope.window.typedHeartRateCategory]];
  }
  const kinds = new Set<string>();
  for (const series of report.quantities) {
    if (!series.days.some(day => day.samples > 0)) continue;
    const normalized = normalizeMeasurementConcept(series.concept);
    if (normalized) kinds.add(normalized);
  }
  return [...kinds].sort();
}

/** Resolve the persisted `*_periods.topic` values for a health-context scope.
 * Legacy sources without `measurementKinds` keep `'measurements'` so pre-change
 * rows retain their conservative invalidation without rewriting stored data. */
export function persistedPeriodTopics(
  scope: HealthContextScope,
  measurementKinds?: readonly string[],
): readonly string[] {
  if (scope.topic !== 'measurements') return [scope.topic];
  if (scope.window.typedHeartRateCategory !== undefined) {
    return [
      `${MEASUREMENT_TOPIC_PREFIX}${typedHeartRateConcept[scope.window.typedHeartRateCategory]}`,
    ];
  }
  if (measurementKinds === undefined) return ['measurements'];
  const normalized = [
    ...new Set(
      measurementKinds
        .map(normalizeMeasurementConcept)
        .filter(kind => kind.length > 0),
    ),
  ].sort();
  if (!normalized.length) return [EMPTY_MEASUREMENTS_TOPIC];
  return normalized.map(kind => `${MEASUREMENT_TOPIC_PREFIX}${kind}`);
}

/** Validate an optional persisted `measurementKinds` array on a period source. */
export function isValidMeasurementKinds(
  value: unknown,
  topic: HealthContextTopic,
): boolean {
  if (value === undefined) return true;
  if (topic !== 'measurements' || !Array.isArray(value)) return false;
  return value.every(
    kind =>
      typeof kind === 'string' && normalizeMeasurementConcept(kind).length > 0,
  );
}
