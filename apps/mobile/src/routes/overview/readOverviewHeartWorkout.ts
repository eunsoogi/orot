import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import type {
  PeriodWorkout,
  WorkoutPeriod,
} from '../../healthkit/workoutPeriodCohort';
import { workoutReadDiagnostics } from '../../healthkit/workoutReadDiagnostics';
import type { WorkoutPeriodResult } from '../../healthkit/workoutPeriodNativeRead';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import {
  awaitIndependentReadSettlement,
  hasPendingWorkoutMetadata,
} from '../../storage/protectedReadEpoch';
import { overviewWorkoutOwnerLease } from './overviewWorkoutOwnerLease';
import { awaitOverviewWorkoutStartupPhase } from './awaitOverviewWorkoutStartupPhase';
import type { OverviewWorkoutReadOwner } from './overviewWorkoutForeground';
import {
  bindOverviewWorkoutReadScope,
  canReacquireOverviewWorkoutSnapshot,
  overviewWorkoutCohortFence,
  overviewWorkoutReadWindow,
} from './overviewWorkoutSnapshotRecovery';
import {
  overviewWorkoutStorage,
  readOverviewWorkoutChoicePeriod,
} from './readOverviewWorkoutChoicePeriod';

export const unavailableOverviewWorkout = { status: 'unavailable' } as const;
type Read = {
  result: WorkoutPeriodResult;
  recoveryOwnerCurrent?: () => boolean;
  snapshotCurrent?: () => boolean;
  recoverWorkoutOnForeground?: () => Promise<Read | undefined>;
  retryWorkout?: () => Promise<Read | undefined>;
};
type PreviousWorkoutOwner = Readonly<{
  database: SqlDatabase;
  period: WorkoutPeriod;
  cohort: readonly PeriodWorkout[];
  choice: string | null;
}>;
const trace = workoutReadDiagnostics('overview');
const unavailable: Read = { result: unavailableOverviewWorkout };

/** A producer only: the parent supplies its exact owner and publishes the group.
 * The positive device proof, authorized selection and complete cohort remain mandatory. */
export async function readOverviewHeartWorkout(
  abort: AbortController,
  parentCurrent: () => boolean,
  now: Date,
  previous?: PreviousWorkoutOwner,
  compatibilityReady?: Promise<boolean>,
  manualRetry = false,
): Promise<Read> {
  const { signal } = abort;
  const native = conversationExecutionNative();
  const current = () =>
    !signal.aborted && parentCurrent() && native?.currentPhase?.() === 'active';
  // Ownership and phase only; the app asks no separate protection witness.
  // Keep the asynchronous boundary so a committing writer settles first.
  const confirm = async () => {
    await null;
    return current();
  };
  try {
    if (
      !native?.bridgeAvailable ||
      (!previous &&
        native.currentPhase?.() === 'unknown' &&
        !(await awaitOverviewWorkoutStartupPhase(
          native,
          signal,
          parentCurrent,
        ))) ||
      !(await trace.observe('protection', confirm))
    )
      return unavailable;
    const storage = overviewWorkoutStorage();
    const database = await storage.openLocalAgentMemoryDatabase();
    if (previous && database !== previous.database) return unavailable;
    const { period, currentWindow } = overviewWorkoutReadWindow(
      previous?.period,
      now,
    );
    const recoveryOwnerCurrent = () =>
      currentWindow() && storage.isCurrentLocalAgentMemoryDatabase(database);
    const liveOwner = () =>
      !signal.aborted && parentCurrent() && recoveryOwnerCurrent();
    const owned = () => liveOwner() && current();
    const settle = () =>
      awaitIndependentReadSettlement(database, undefined, signal);
    let priorCohort = previous?.cohort;
    let priorChoice = previous?.choice;
    let preparedForRecovery: boolean | undefined;
    let recoveredNative = false;
    while (owned()) {
      // Owner-only: unrelated writers neither delay nor retire this read.
      const epoch = overviewWorkoutOwnerLease(recoveryOwnerCurrent);
      const target: OverviewWorkoutReadOwner = { abort, epoch };
      let retained = false;
      try {
        const eligible = bindOverviewWorkoutReadScope(target, owned, settle);
        if (!eligible()) return unavailable;
        const repository = createRecordRepository(database);
        const cohort = overviewWorkoutCohortFence(priorCohort);
        let observed: readonly PeriodWorkout[] | undefined;
        let observedChoice: string | null | undefined;
        const { result, nativeUnavailable, transientBridgeFailure } =
          await readOverviewWorkoutChoicePeriod(undefined, period, {
            repository,
            signal,
            current: eligible,
            confirm,
            waitForOwner: target.waitForOwner,
            readSavedSelection: true,
            observeSelection: async witness => {
              observedChoice = witness;
            },
            observeReadCohort: value => {
              observed = value;
            },
            admitNativeCohort: value =>
              (priorChoice === undefined || observedChoice === priorChoice) &&
              cohort.admit(value),
          });
        // The active database epoch and exact dispatched cohort fence this read.
        const resultCurrent = async () =>
          (!hasPendingWorkoutMetadata(database) || (await settle())) &&
          eligible() &&
          (await confirm()) &&
          eligible();
        // An epoch lost after the shared proof uses the same one reacquisition.
        const validated = result && (await resultCurrent());
        if (
          !validated &&
          !nativeUnavailable &&
          (cohort.dispatched()
            ? !recoveredNative
            : preparedForRecovery !== recoveredNative) &&
          (await canReacquireOverviewWorkoutSnapshot(
            target.epoch?.current(),
            owned,
            settle,
            confirm,
          ))
        ) {
          priorCohort ??= cohort.dispatched() ?? observed;
          if (priorChoice === undefined) priorChoice = observedChoice;
          if (cohort.dispatched()) {
            recoveredNative = true;
            continue;
          }
          // Preserve the native retry budget. Only the shared connection may
          // still need its compatibility projection to configure TEMP storage.
          preparedForRecovery = recoveredNative;
          if (
            priorCohort ||
            !compatibilityReady ||
            typeof storage.readIsolatedOverview === 'function' ||
            (await compatibilityReady)
          )
            continue;
        }
        if (!validated || !result) return unavailable;
        if (result.status === 'unavailable') {
          const dispatched = cohort.dispatched();
          // A protection refusal or stale owner is terminal. A busy bridge can be
          // re-read once on foreground with the same protected source.
          if (
            (previous && !manualRetry) ||
            !transientBridgeFailure ||
            !dispatched?.length ||
            observedChoice === undefined
          )
            return unavailable;
          const dispatchedOwner = {
            database,
            period,
            choice: observedChoice,
            cohort: dispatched.map(workout => ({ ...workout })),
          };
          let recoveryClaimed = false;
          const recover = async (manual: boolean) => {
            if (recoveryClaimed || !owned()) return;
            recoveryClaimed = true;
            try {
              if (!(await confirm()) || !liveOwner()) return;
              return await readOverviewHeartWorkout(
                abort,
                parentCurrent,
                now,
                dispatchedOwner,
                undefined,
                manual,
              );
            } finally {
              if (manual) recoveryClaimed = false;
            }
          };
          // Explicit recovery shares the guarded owner, selection and actual
          // cohort, but can offer another retry for another transient result.
          return {
            result: unavailable.result,
            recoveryOwnerCurrent,
            retryWorkout: () => recover(true),
            ...(!previous && {
              recoverWorkoutOnForeground: () => recover(false),
            }),
          };
        }
        target.settled = true;
        retained = true;
        signal.addEventListener('abort', () => target.epoch?.dispose(), {
          once: true,
        });
        return {
          result,
          recoveryOwnerCurrent,
          snapshotCurrent: () =>
            liveOwner() && target.epoch?.current() === true,
        };
      } finally {
        if (!retained) target.epoch?.dispose();
      }
    }
    return unavailable;
  } catch {
    return unavailable;
  }
}
