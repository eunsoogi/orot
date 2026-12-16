import { HealthObservationSchema } from '@orot/domain';
import type { SqlValue } from '@orot/storage';
import type { HealthPatternQuantitySelector } from './types';

/** Before aggregation, bind a closed app-owned subset; the sensor/deletion
 * rules and timestamp boundaries stay in the canonical quantity query. */
export function bindHealthPatternPoints(
  selectors: readonly HealthPatternQuantitySelector[],
  parameters: SqlValue[],
) {
  const keys = new Set(
    selectors.map(({ concept, unit }) => concept + ':' + unit),
  );
  if (
    keys.size === 0 ||
    keys.size !== selectors.length ||
    keys.size > 3 ||
    ![...keys].every(
      key =>
        key === 'body_mass:kg' ||
        key === 'blood pressure systolic:mmHg' ||
        key === 'blood pressure diastolic:mmHg',
    )
  )
    throw new RangeError('Invalid selected pattern quantity cohort.');
  parameters.push(JSON.stringify(selectors));
  return parameters.length;
}

export function healthPatternPointFilter(
  parameter: number,
  conceptSql: string,
  unitSql: string,
) {
  return `AND EXISTS (
    SELECT 1 FROM json_each(?${parameter}) selected_pattern
    WHERE json_extract(selected_pattern.value, '$.concept') = (${conceptSql})
      AND json_extract(selected_pattern.value, '$.unit') = (${unitSql})
  )`;
}

/** The contextual BP companion can verify pairing without hydrating its raw row. */
export function healthPatternPointEvidence(parameter: number) {
  return `EXISTS (
    SELECT 1 FROM json_each(?${parameter}) selected_pattern
    WHERE json_extract(selected_pattern.value, '$.concept') = d.concept
      AND json_extract(selected_pattern.value, '$.unit') = d.unit
      AND json_extract(selected_pattern.value, '$.capture') = 1
  )`;
}

/** Only the single chosen SQL row is allowed to carry original source data. */
export function selectedPatternSingleRecord(payload: unknown) {
  return typeof payload === 'string'
    ? {
        selectedSingleRecord: HealthObservationSchema.parse(
          JSON.parse(payload),
        ),
      }
    : {};
}

export type HealthQuantityFamily =
  | 'all'
  | 'measurements'
  | 'activity'
  | 'ordinary-heart-rate'
  | 'overview-workouts'
  | 'overview-steps'
  | 'overview-body-mass'
  | 'pattern-point-measurements';
/** Canonical quantity family admission is applied before any sensor aggregation. */
export function healthQuantityFamilyFilter(
  family: HealthQuantityFamily,
  concept: string,
  activity: string,
) {
  if (family === 'all') return '';
  if (family === 'activity') return `AND ${activity}`;
  if (family === 'overview-steps') return `AND ${concept} = 'step_count'`;
  if (family === 'overview-workouts')
    return `AND ${concept} = 'workout_duration'`;
  if (family === 'overview-body-mass')
    return `AND ${overviewBodyMassConcept(concept)}`;
  if (family === 'ordinary-heart-rate') return `AND ${concept} = 'heart_rate'`;
  if (family === 'pattern-point-measurements')
    return `AND ${concept} IN ('body_mass', 'weight', 'blood pressure systolic', 'blood_pressure_systolic', 'blood pressure diastolic', 'blood_pressure_diastolic')`;
  return `AND NOT (${activity})`;
}

export const overviewBodyMassConcept = (concept: string) =>
  `${concept} IN ('body_mass', 'weight')`;
