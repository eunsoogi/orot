import type { RecordMap, SqlDatabase } from '@orot/storage';
import {
  subscribeLocalDataClear,
  type HealthKitRemovalOwner,
} from '../storage/localDataClearEvents';
import type { CommonObservationFeature } from './commonObservations/types';
import { createHealthKitImportCommitSignal } from './healthKitImportCommitSignal';

export const heartCategories = {
  heartRate: 'heart_rate',
  restingHeartRate: 'resting_heart_rate',
  walkingHeartRateAverage: 'walking_heart_rate_average',
  workouts: 'workouts',
} as const;
type Feature = keyof typeof heartCategories;
type Time = readonly [start: number, end: number];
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
  feature: CommonObservationFeature,
  committedCurrent?: () => boolean,
) {
  if (!Object.prototype.hasOwnProperty.call(heartCategories, feature)) return;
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
    epoch === clearEpoch && owners.get(repository) === owner && owner.current();
  return {
    identity,
    record(row: RecordMap['health_observation']) {
      const start = Date.parse(row.effectiveAt);
      const end =
        feature === 'workouts' ? Date.parse(row.endedAt ?? '') : start;
      if (Number.isFinite(start) && Number.isFinite(end) && start <= end)
        times.push([start, end]);
    },
    publish(unmirroredDeletion: boolean) {
      // A native workout-linked sample may never have had a mirror row.
      // No timestamp is known in that case; retire only the same owner's workout result.
      if (current() && (times.length || unmirroredDeletion))
        signal.notify(
          owner.database,
          feature as Feature,
          times,
          unmirroredDeletion ? nativeRemoval : undefined,
          identity,
        );
    },
  };
}
