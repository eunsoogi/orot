import { TimestampSchema } from '@orot/domain';
import {
  localQueryTimestampKey,
  type HealthObservationMonthWindow,
  type RecordMap,
  type SqlDatabase,
} from '@orot/storage';
import {
  subscribeLocalDataClear,
  type HealthKitRemovalOwner,
} from '../storage/localDataClearEvents';
import type { HealthKitFeature } from './types';
import { createHealthKitImportCommitSignal } from './healthKitImportCommitSignal';

export const observationImportCategories = {
  heartRate: 'heart_rate',
  restingHeartRate: 'resting_heart_rate',
  walkingHeartRateAverage: 'walking_heart_rate_average',
  workouts: 'workouts',
  bodyMass: 'body_mass',
  steps: 'steps',
  bloodPressure: 'blood_pressure',
  sleep: 'sleep',
} as const satisfies Record<Exclude<HealthKitFeature, 'medications'>, string>;
type Feature = keyof typeof observationImportCategories;
type Time = readonly [start: string, end: string];

const concepts = new Map<string, string>([
  ['heart_rate', 'heart_rate'],
  ['resting_heart_rate', 'resting_heart_rate'],
  ['walking_heart_rate_average', 'walking_heart_rate_average'],
  ['step_count', 'steps'],
  ['body_mass', 'body_mass'],
  ['workout_duration', 'workouts'],
  ['blood pressure systolic', 'blood_pressure'],
  ['blood pressure diastolic', 'blood_pressure'],
  ['HKCategoryTypeIdentifierSleepAnalysis', 'sleep'],
]);
export const recordsObservationCategory = (concept: string | undefined) =>
  concept && concepts.get(concept);

export function recordsObservationTime(value: unknown) {
  const parsed = TimestampSchema.safeParse(value);
  if (!parsed.success || !Number.isFinite(Date.parse(parsed.data))) return;
  return localQueryTimestampKey(parsed.data);
}

/** Match the stored projection's existing window. Detail/summary pages use
 * the recorded instant; sleep overlaps the month and earlier step packets
 * can affect completeness. Workout-linked pulse also uses workout intervals. */
export function recordsObservationWindowMatch(
  category: string,
  window: HealthObservationMonthWindow,
  projection: 'chart' | 'page' = 'chart',
) {
  const from = recordsObservationTime(window.fromInclusive);
  const to = recordsObservationTime(window.toInclusive);
  return ([start, end]: Time) => {
    if (!from || !to || from > to) return false;
    if (projection === 'page') return from <= start && start <= to;
    if (category === 'sleep') return start < to && from < end && start < end;
    if (category === 'steps')
      return start <= to && (from <= start || from < end);
    if (category === 'workout_heart_rate') return start <= to && from <= end;
    return from <= start && start <= to;
  };
}
export type RecordsObservationOwner = Readonly<{
  database: SqlDatabase;
  current(): boolean;
}>;
const owners = new WeakMap<object, RecordsObservationOwner>();
// Only the exact removal receipt can prove it already covered a common commit.
const companionChanges = new WeakMap<object, object>();
type Change = [
  SqlDatabase,
  Feature,
  readonly Time[],
  HealthKitRemovalOwner | undefined,
  object,
];
const signal = createHealthKitImportCommitSignal<Change>();
let clearEpoch = 0;
subscribeLocalDataClear(() => clearEpoch++);

export const subscribeRecordsObservationCommit = signal.subscribe;
export const recordsObservationClearEpoch = () => clearEpoch;
export const recordsObservationCompanion = (receipt: object) =>
  companionChanges.get(receipt);
export const recordsObservationOwner = (repository: object | undefined) =>
  repository && owners.get(repository);

/** A timing wrapper is only another reference to the original writer. */
export function inheritRecordsObservationImportOwner<T extends object>(
  source: object,
  wrapper: T,
): T {
  const owner = owners.get(source);
  if (owner)
    owners.set(wrapper, {
      database: owner.database,
      current: () => owners.get(source) === owner && owner.current(),
    });
  return wrapper;
}

/** Authority is the canonical local database, not a screen or a HealthKit identifier. */
export function bindRecordsObservationImportOwner(
  repository: object,
  database: SqlDatabase,
  current: () => boolean,
) {
  owners.set(repository, { database, current });
}

export function recordsObservationAuthority(owns?: () => boolean) {
  try {
    return !owns || owns() === true;
  } catch {
    return false;
  }
}

export function captureRecordsHealthKitRemoval(
  repository: object,
  owns?: () => boolean,
  identity?: object,
) {
  const owner = owners.get(repository);
  if (!owner) return;
  const epoch = clearEpoch;
  const receipt = {
    database: owner.database,
    mayRefresh: () =>
      epoch === clearEpoch &&
      owners.get(repository) === owner &&
      owner.current() &&
      recordsObservationAuthority(owns),
  };
  if (identity) companionChanges.set(receipt, identity);
  return receipt;
}

export function captureRecordsObservationCommit(
  repository: object,
  feature: Feature,
  committedCurrent?: () => boolean,
) {
  const owner = owners.get(repository);
  if (!owner?.current()) return;
  const epoch = clearEpoch;
  const times: Time[] = [];
  const identity = {};
  // A native-only removal has no SQLite row, but it came from the same
  // committed import as a mirrored removal and retains that writer's proof.
  const nativeRemoval =
    feature === 'heartRate'
      ? captureRecordsHealthKitRemoval(repository, committedCurrent)
      : undefined;
  const current = () =>
    epoch === clearEpoch &&
    owners.get(repository) === owner &&
    owner.current() &&
    recordsObservationAuthority(committedCurrent);
  return {
    identity,
    record(row: RecordMap['health_observation'] | null) {
      if (!row) return;
      const start = recordsObservationTime(row.effectiveAt);
      const end =
        row.endedAt === undefined ? start : recordsObservationTime(row.endedAt);
      if (start && end && start <= end) times.push([start, end]);
    },
    publish(unmirroredDeletion = false) {
      // A native workout-linked sample may never have had a mirror row.
      // No timestamp is known in that case; retire only the same owner's workout result.
      if (current() && (times.length || unmirroredDeletion))
        signal.notify(
          owner.database,
          feature,
          times,
          unmirroredDeletion ? nativeRemoval : undefined,
          identity,
        );
    },
  };
}
