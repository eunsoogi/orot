import { compareHealthKitTimestamps } from '../commonObservations/time';

/** The fields that decide how imported blood-pressure components pair. */
export interface BloodPressureComponentRecord {
  readonly id: string;
  readonly concept: string;
  readonly effectiveAt: string;
  readonly provenance: { readonly sourceRecordIds: readonly string[] };
}

export interface BloodPressurePair<T extends BloodPressureComponentRecord> {
  readonly id: string;
  readonly effectiveAt: string;
  readonly systolic: T | null;
  readonly diastolic: T | null;
}

/** Only the exact imported concepts are blood pressure. Home, Records and the
 * Records SQLite category filter share this rule, so their counts agree;
 * other spellings and casings stay ordinary ('other') records. */
export function bloodPressureComponent(
  concept: string,
): 'systolic' | 'diastolic' | undefined {
  switch (concept) {
    case 'blood pressure systolic':
      return 'systolic';
    case 'blood pressure diastolic':
      return 'diastolic';
    default:
      return undefined;
  }
}

/** Records and Home share one pairing rule: only components with the same
 * imported HealthKit correlation ID pair, never by nearby timestamps. Input is
 * read newest first, so the first component of a repeated kind wins. */
export function pairBloodPressureComponents<
  T extends BloodPressureComponentRecord,
>(records: readonly T[]): BloodPressurePair<T>[] {
  const ordered = [...records].sort(
    (left, right) =>
      compareHealthKitTimestamps(right.effectiveAt, left.effectiveAt) ||
      left.id.localeCompare(right.id),
  );
  const pairs = new Map<string, BloodPressurePair<T>>();
  for (const record of ordered) {
    const component = bloodPressureComponent(record.concept);
    if (!component) continue;
    const correlationId =
      record.provenance.sourceRecordIds.length > 1
        ? record.provenance.sourceRecordIds[0]
        : undefined;
    let id = correlationId ?? 'unpaired:' + record.id;
    let current = pairs.get(id);
    if (current?.[component]) {
      id += ':' + record.id;
      current = undefined;
    }
    const systolic =
      component === 'systolic' ? record : (current?.systolic ?? null);
    const diastolic =
      component === 'diastolic' ? record : (current?.diastolic ?? null);
    const effectiveAt =
      systolic && diastolic
        ? compareHealthKitTimestamps(
            systolic.effectiveAt,
            diastolic.effectiveAt,
          ) > 0
          ? systolic.effectiveAt
          : diastolic.effectiveAt
        : record.effectiveAt;
    pairs.set(id, { id, effectiveAt, systolic, diastolic });
  }
  // Compare instants, not strings: offsets differ across midnight and DST.
  return [...pairs.values()].sort((left, right) =>
    compareHealthKitTimestamps(right.effectiveAt, left.effectiveAt),
  );
}
