import type { HealthObservation } from '@orot/domain';

const primaryPrefix = 'healthkit:workouts:';
const uuidSegments = [8, 4, 4, 4, 12];
const uuid = new RegExp(
  `^${uuidSegments.map((size) => `[0-9a-f]{${size}}`).join('-')}$`,
  'iu',
);
const uuidGlob = uuidSegments.map((size) => '[0-9a-f]'.repeat(size)).join('-');

/** Suppress a stored alias only when the current canonical HealthKit sample
 * proves the same original source, measured interval, activity and active duration.
 * Equal time windows or distinct UUIDs alone are never duplicate evidence. */
export function isCanonicalWorkoutDisplayRowSql(
  id: string,
  payload: string,
  at: string,
) {
  const extract = (field: string, expression = payload) =>
    `json_extract(${expression}, '$.${field}')`;
  const original = extract('provenance.sourceRecordIds[0]');
  const equivalent = [
    'observationKind',
    'concept',
    'endedAt',
    'value.kind',
    'value.unit',
    'value.amount',
    'workout',
    'provenance.origin',
    'provenance.sourceRecordIds',
    'provenance.source',
  ].map(
    (field) =>
      `${extract(field, 'canonical.payload_json')} IS ${extract(field)}`,
  );
  return `CASE WHEN ${extract('concept')} = 'workout_duration'
    AND ${extract('provenance.origin')} = 'imported'
    AND ${extract('provenance.source.system')} = 'healthkit'
    AND length(${extract('provenance.source.sourceIdentifier')}) > 0
    AND json_array_length(${payload}, '$.provenance.sourceRecordIds') = 1
    AND lower(${original}) GLOB '${uuidGlob}'
    AND length(${extract('endedAt')}) > 0
    AND json_type(${payload}, '$.workout') = 'object'
    AND ${id} <> '${primaryPrefix}' || ${original}
    THEN NOT EXISTS (
      SELECT 1 FROM health_observations canonical
      WHERE canonical.id = '${primaryPrefix}' || ${original}
        AND canonical.effective_at = ${at}
        AND ${equivalent.join(' AND ')}
        AND NOT EXISTS (SELECT 1 FROM transcript_artifact_staleness stale
          WHERE stale.artifact_kind = 'health_observation' AND stale.artifact_id = canonical.id)
    ) ELSE 1 END`;
}

export function isCanonicalWorkoutDisplayRecord(
  row: HealthObservation,
  admitted: ReadonlyMap<string, HealthObservation>,
): boolean {
  const { provenance } = row;
  const original = provenance.sourceRecordIds?.[0];
  if (
    row.concept !== 'workout_duration' ||
    !row.workout ||
    !row.endedAt ||
    provenance.origin !== 'imported' ||
    provenance.source?.system !== 'healthkit' ||
    !provenance.source.sourceIdentifier ||
    provenance.sourceRecordIds?.length !== 1 ||
    !original ||
    !uuid.test(original) ||
    row.id === primaryPrefix + original
  )
    return true;
  const canonical = admitted.get(primaryPrefix + original);
  return (
    !canonical ||
    canonical.effectiveAt !== row.effectiveAt ||
    canonical.endedAt !== row.endedAt ||
    canonical.concept !== row.concept ||
    canonical.observationKind !== row.observationKind ||
    canonical.value.kind !== 'quantity' ||
    row.value.kind !== 'quantity' ||
    canonical.value.amount !== row.value.amount ||
    canonical.value.unit !== row.value.unit ||
    canonical.provenance.origin !== provenance.origin ||
    JSON.stringify(canonical.provenance.sourceRecordIds) !==
      JSON.stringify(provenance.sourceRecordIds) ||
    JSON.stringify(canonical.provenance.source) !==
      JSON.stringify(provenance.source) ||
    JSON.stringify(canonical.workout) !== JSON.stringify(row.workout)
  );
}
