import type { HealthObservationMonthWindow, SqlDatabase } from '@orot/storage';
import { AppState } from 'react-native';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import {
  sourceDeletionDetailsInDispatch,
  type HealthKitRemovalOwner,
  type LocalSourceDeletionOrigin,
} from '../storage/localDataClearEvents';
import {
  heartCategories,
  recordsObservationClearEpoch,
  recordsObservationCompanion,
  recordsObservationOwner,
  subscribeRecordsObservationCommit,
  type RecordsObservationOwner as Owner,
} from './recordsObservationChanges';

export {
  bindRecordsObservationImportOwner,
  captureRecordsHealthKitRemoval,
  captureRecordsObservationCommit,
  recordsObservationAuthority,
} from './recordsObservationChanges';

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
  const withdrawalForeground = () =>
    AppState.currentState === 'active' && foreground();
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
      if (phase !== 'active' || !withdrawalForeground()) return;
      cancelDeferred();
      armWithdrawal(source);
      reload();
    });
    deferred = ticket;
  };
  const arm = (source: Owner) => {
    const epoch = recordsObservationClearEpoch();
    const scope = receiptScope;
    pending = {
      database: source.database,
      current: () =>
        epoch === recordsObservationClearEpoch() &&
        scope === receiptScope &&
        source.current(),
    };
  };
  const armWithdrawal = (source: Owner) =>
    arm({
      database: source.database,
      current: () => source.current() && withdrawalForeground(),
    });
  const beginWithdrawal = (
    removed: HealthKitRemovalOwner,
    reload: () => void,
  ): boolean | null => {
    const source = owner;
    if (!source || source.database !== removed.database || !source.current())
      return null;
    if (!removed.mayRefresh()) return false;
    const companion = recordsObservationCompanion(removed);
    if (companion) coveredChanges.add(companion);
    const receipt = {
      database: source.database,
      current: () => source.current() && removed.mayRefresh(),
    };
    // A lifecycle edge can release this already committed removal once.
    // It cannot reopen a chart without a receipt or authorize a replacement DB.
    if (!withdrawalForeground()) {
      resumeWithdrawal(receipt, reload);
      return false;
    }
    cancelDeferred();
    armWithdrawal(receipt);
    return true;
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
      return beginWithdrawal(removed, reload);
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
      return bind(recordsObservationOwner(repository), expected);
    },
    bindDatabase(
      database: SqlDatabase,
      current: () => boolean,
      expected?: Owner,
    ) {
      return bind({ database, current }, expected);
    },
    subscribe(reload: () => void, retire?: (foreground: boolean) => void) {
      return subscribeRecordsObservationCommit(
        (database, feature, times, nativeRemoval, identity) => {
          if (owner?.database !== database || !owner.current()) return;
          if (coveredChanges.has(identity)) return;
          const isWorkout = category === 'workout_heart_rate';
          const active = foreground();
          if (isWorkout && nativeRemoval) {
            const read = beginWithdrawal(nativeRemoval, () => retire?.(true));
            if (read !== null) retire?.(read);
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
