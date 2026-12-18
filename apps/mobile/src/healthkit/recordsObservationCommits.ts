import type {
  HealthObservationMonthWindow,
  RecordMap,
  SqlDatabase,
} from '@orot/storage';
import { AppState } from 'react-native';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import {
  sourceDeletionDetailsInDispatch,
  subscribeLocalDataClear,
  type LocalSourceDeletionOrigin,
} from '../storage/localDataClearEvents';
import type { CommonObservationFeature } from './commonObservations/types';
import { createHealthKitImportCommitSignal } from './healthKitImportCommitSignal';

const heartCategories = {
  heartRate: 'heart_rate',
  restingHeartRate: 'resting_heart_rate',
  walkingHeartRateAverage: 'walking_heart_rate_average',
  workouts: 'workouts',
} as const;
type Feature = keyof typeof heartCategories;
type Time = readonly [start: number, end: number];
type Owner = Readonly<{ database: SqlDatabase; current(): boolean }>;
const owners = new WeakMap<object, Owner>();
// Only the exact removal receipt can prove it already covered a common commit.
const companionChanges = new WeakMap<object, object>();
type Change = [SqlDatabase, Feature, readonly Time[], boolean, object];
const signal = createHealthKitImportCommitSignal<Change>();
let clearEpoch = 0;
subscribeLocalDataClear(() => clearEpoch++);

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
) {
  if (!Object.prototype.hasOwnProperty.call(heartCategories, feature)) return;
  const owner = owners.get(repository);
  if (!owner?.current()) return;
  const epoch = clearEpoch;
  const times: Time[] = [];
  const identity = {};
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
          unmirroredDeletion,
          identity,
        );
    },
  };
}

/** A commit can request a protected reread, not replace its owner/window or grant access.
 * A foreground check only gates a real event; an app-state change does not issue reads. */
export function recordsChartImportScope(
  category: string,
  { fromInclusive, toInclusive }: HealthObservationMonthWindow,
) {
  const from = Date.parse(fromInclusive);
  const to = Date.parse(toInclusive);
  const currentPhase = conversationExecutionNative()?.currentPhase;
  const foreground = () => currentPhase?.() === 'active';
  let owner: Owner | undefined;
  let pending: Owner | undefined;
  let claimed = false;
  let deferred: ReturnType<typeof subscribeToAppStateChanges> | undefined;
  let receiptScope = {};
  const coveredChanges = new WeakSet<object>();
  const cancelDeferred = () => {
    deferred?.remove();
    deferred = undefined;
  };
  const discard = () => {
    // A protected interruption must never turn a committed attempt into the
    // generic first-read lane on unlock, even before it entered transport.
    const hadReceipt =
      claimed || pending !== undefined || deferred !== undefined;
    cancelDeferred();
    receiptScope = {};
    pending = undefined;
    claimed = false;
    return hadReceipt;
  };
  const resumeWithdrawal = (source: Owner, reload: () => void) => {
    cancelDeferred();
    const ticket = subscribeToAppStateChanges(phase => {
      if (ticket !== deferred) return;
      if (!source.current()) return cancelDeferred();
      if (
        phase !== 'active' ||
        AppState.currentState !== 'active' ||
        !foreground()
      )
        return;
      cancelDeferred();
      arm(source);
      reload();
    });
    deferred = ticket;
  };
  const arm = (source: Owner) => {
    const epoch = clearEpoch;
    const scope = receiptScope;
    pending = {
      database: source.database,
      current: () =>
        epoch === clearEpoch && scope === receiptScope && source.current(),
    };
  };
  const bind = (next: Owner | undefined, expected?: Owner) => {
    if (
      expected &&
      (next?.database !== expected.database || !expected.current())
    )
      return false;
    owner = next;
    return true;
  };
  return {
    discard,
    withdraw(
      origin: LocalSourceDeletionOrigin,
      reload: () => void,
    ): boolean | null {
      if (origin !== 'healthkit') return true;
      const removed = sourceDeletionDetailsInDispatch()?.healthKitRemovalOwner;
      // Preserve conservative withdrawal if a legacy writer did not have exact ownership.
      if (!removed) return foreground();
      if (owner?.database !== removed.database || !owner.current()) return null;
      if (!removed.mayRefresh()) return false;
      const companion = companionChanges.get(removed);
      if (companion) coveredChanges.add(companion);
      const source = owner;
      const receipt = {
        database: source.database,
        current: () => source.current() && removed.mayRefresh(),
      };
      // A lifecycle edge can release this already committed removal once.
      // It cannot reopen a chart with no receipt or authorize a replacement DB.
      if (!foreground()) {
        resumeWithdrawal(receipt, reload);
        return false;
      }
      cancelDeferred();
      arm(receipt);
      return true;
    },
    mayDispatch(expected?: Owner) {
      return !expected || (expected.current() && foreground());
    },
    take() {
      const expected = pending;
      pending = undefined;
      claimed = expected !== undefined;
      return expected;
    },
    bindRepository(repository: object | undefined, expected?: Owner) {
      return bind(repository && owners.get(repository), expected);
    },
    bindDatabase(
      database: SqlDatabase,
      current: () => boolean,
      expected?: Owner,
    ) {
      return bind({ database, current }, expected);
    },
    subscribe(reload: () => void, retire?: (foreground: boolean) => void) {
      return signal.subscribe(
        (database, feature, times, unmirroredDeletion, identity) => {
          if (owner?.database !== database || !owner.current()) return;
          if (coveredChanges.has(identity)) return;
          const isWorkout = category === 'workout_heart_rate';
          const active = foreground();
          if (isWorkout && unmirroredDeletion) {
            if (active) arm(owner);
            retire?.(active);
            return;
          }
          const affects =
            category === heartCategories[feature] ||
            (isWorkout && (feature === 'workouts' || feature === 'heartRate'));
          if (
            affects &&
            active &&
            times.some(([start, end]) => start <= to && from <= end)
          ) {
            cancelDeferred();
            arm(owner);
            reload();
          }
        },
      );
    },
  };
}
