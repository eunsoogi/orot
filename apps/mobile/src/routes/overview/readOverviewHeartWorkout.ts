import type { PeriodWorkout } from '../../healthkit/workoutPeriodCohort';
import { boundedOverviewWorkout } from './overviewWorkoutDeadline';
import type { Read, PreviousWorkoutOwner } from './overviewWorkoutReadTypes';
import { createRecordRepository } from '@orot/storage';
import { workoutReadDiagnostics } from '../../healthkit/workoutReadDiagnostics';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import {
  acquireWorkoutReadEpoch,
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
  admitted?: () => void,
): Promise<Read> {
  const { signal } = abort;
  const native = conversationExecutionNative();
  const current = () =>
    !signal.aborted && parentCurrent() && native?.currentPhase?.() === 'active';
  // Ordinary reads keep their existing asynchronous ownership boundary.
  // A deadline replacement additionally needs fresh native protection both
  // before admission and at final publication, not the prior owner's proof.
  const confirm = async () => {
    await null;
    if (!current()) return false;
    return (
      !previous?.nativeDeadlineRecovery ||
      ((await native?.protectedDataAvailable()) === true && current())
    );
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
      // Regular reads ignore unrelated writers; a deadline replacement pins the workout revision.
      const deadlineRecovery = previous?.nativeDeadlineRecovery === true;
      const epoch = deadlineRecovery
        ? acquireWorkoutReadEpoch(database)
        : overviewWorkoutOwnerLease(recoveryOwnerCurrent);
      if (!epoch) return unavailable;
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
            admitNativeCohort: value => {
              if (
                (priorChoice !== undefined && observedChoice !== priorChoice) ||
                !cohort.admit(value)
              )
                return false;
              admitted?.();
              return true;
            },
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
          !deadlineRecovery &&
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
          const nativeDeadline = transientBridgeFailure === 'timeout';
          const dispatched = cohort.dispatched();
          // Generic native refusal and a second deadline attempt are terminal.
          // Unlike a legacy busy result, a deadline never schedules a foreground read.
          if (
            previous?.nativeDeadlineRecovery ||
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
            ...(nativeDeadline && { nativeDeadlineRecovery: true as const }),
          };
          let recoveryClaimed = false;
          const recover = async (manual: boolean) => {
            if (recoveryClaimed || !owned()) return;
            recoveryClaimed = true;
            try {
              return await boundedOverviewWorkout(abort, async admitRetry => {
                if (!(await confirm()) || !liveOwner()) return;
                if (
                  nativeDeadline &&
                  ((await native?.protectedDataAvailable()) !== true ||
                    !owned())
                )
                  return;
                return readOverviewHeartWorkout(
                  abort,
                  parentCurrent,
                  now,
                  dispatchedOwner,
                  undefined,
                  manual,
                  admitRetry,
                );
              });
            } finally {
              if (manual && !nativeDeadline) recoveryClaimed = false;
            }
          };
          // Explicit retry uses the same guarded owner, selection and cohort.
          return {
            result: unavailable.result,
            recoveryOwnerCurrent: () =>
              (!nativeDeadline || (!recoveryClaimed && !signal.aborted)) &&
              recoveryOwnerCurrent(),
            retryWorkout: () => recover(true),
            ...(!previous &&
              !nativeDeadline && {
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
