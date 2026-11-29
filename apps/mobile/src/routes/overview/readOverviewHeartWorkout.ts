import { createRecordRepository } from '@orot/storage';
import type { PeriodWorkout } from '../../healthkit/workoutPeriodCohort';
import { workoutReadDiagnostics } from '../../healthkit/workoutReadDiagnostics';
import type { WorkoutPeriodResult } from '../../healthkit/workoutPeriodNativeRead';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import {
  acquireWorkoutReadEpoch,
  awaitIndependentReadSettlement,
  hasPendingWorkoutMetadata,
} from '../../storage/protectedReadEpoch';
import { bindAcceptedOverviewWorkoutDisplay } from './acceptedOverviewWorkoutDisplay';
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
  revalidate?: NonNullable<OverviewWorkoutReadOwner['revalidateDisplay']>;
};
const trace = workoutReadDiagnostics('overview');
const unavailable: Read = { result: unavailableOverviewWorkout };

/** A producer only: the parent supplies its exact owner and publishes the group.
 * The positive device proof, authorized selection and complete cohort remain mandatory. */
export async function readOverviewHeartWorkout(
  abort: AbortController,
  parentCurrent: () => boolean,
  ordinaryReady: Promise<boolean>,
  now: Date,
): Promise<Read> {
  const { signal } = abort;
  const native = conversationExecutionNative();
  const current = () =>
    !signal.aborted && parentCurrent() && native?.currentPhase?.() === 'active';
  const confirm = async () =>
    current() && (await native?.protectedDataAvailable()) === true && current();
  try {
    if (
      !native?.bridgeAvailable ||
      !(await trace.observe('protection', confirm))
    )
      return unavailable;
    const storage = overviewWorkoutStorage();
    const database = await storage.openLocalAgentMemoryDatabase();
    const { period, currentWindow } = overviewWorkoutReadWindow(undefined, now);
    const owned = () =>
      current() &&
      currentWindow() &&
      storage.isCurrentLocalAgentMemoryDatabase(database);
    const settle = () =>
      awaitIndependentReadSettlement(database, undefined, signal);
    const dataVersion = async () =>
      (await database.execute('PRAGMA data_version')).rows[0]?.data_version;
    let priorCohort: readonly PeriodWorkout[] | undefined;
    let priorChoice: string | null | undefined;
    let originalVersion: number | undefined;
    let preparedAgain = false;
    let recoveredNative = false;
    while (owned()) {
      let epoch = acquireWorkoutReadEpoch(database);
      while (!epoch && owned()) {
        if (!(await settle()) || !(await confirm())) return unavailable;
        epoch = acquireWorkoutReadEpoch(database);
      }
      const target: OverviewWorkoutReadOwner = { abort, epoch };
      let retained = false;
      try {
        const eligible = bindOverviewWorkoutReadScope(target, owned, settle);
        if (!eligible()) return unavailable;
        const version = await dataVersion();
        if (typeof version !== 'number' || !Number.isSafeInteger(version))
          return unavailable;
        originalVersion ??= version;
        if (originalVersion !== version) return unavailable;
        const repository = createRecordRepository(database);
        const cohort = overviewWorkoutCohortFence(priorCohort);
        let observed: readonly PeriodWorkout[] | undefined;
        let observedChoice: string | null | undefined;
        const accepted = bindAcceptedOverviewWorkoutDisplay({
          target,
          database,
          repository,
          period,
          ownsScope: owned,
          awaitWriter: settle,
          confirm,
          admitted: eligible,
          cohort: cohort.dispatched,
        });
        const { result, nativeUnavailable } =
          await readOverviewWorkoutChoicePeriod(undefined, period, {
            repository,
            signal,
            current: eligible,
            confirm,
            waitForOwner: target.waitForOwner,
            readSavedSelection: true,
            observeSelection: async witness => {
              observedChoice = witness;
              await accepted.observeSelection(witness);
            },
            observeReadCohort: value => {
              observed = value;
            },
            admitNativeCohort: value =>
              (priorChoice === undefined || observedChoice === priorChoice) &&
              cohort.admit(value),
          });
        if (
          !result &&
          !nativeUnavailable &&
          (cohort.dispatched() ? !recoveredNative : !preparedAgain) &&
          (await canReacquireOverviewWorkoutSnapshot(
            target.epoch?.current(),
            owned,
            settle,
            confirm,
          ))
        ) {
          priorCohort = cohort.dispatched() ?? observed;
          priorChoice = observedChoice;
          if (cohort.dispatched()) {
            recoveredNative = true;
            continue;
          }
          // Early preparation can race chart startup before any native call.
          // That retry does not spend the one exact dispatched-cohort recovery.
          preparedAgain = true;
          if (priorCohort || (await ordinaryReady)) continue;
        }
        if (!result || result.status === 'unavailable') return unavailable;
        if (hasPendingWorkoutMetadata(database) && !(await settle()))
          return unavailable;
        if (
          !eligible() ||
          !(await confirm()) ||
          (await dataVersion()) !== version ||
          !eligible()
        )
          return unavailable;
        target.settled = true;
        retained = true;
        signal.addEventListener('abort', () => target.epoch?.dispose(), {
          once: true,
        });
        return {
          result,
          revalidate: async () =>
            (await confirm())
              ? ((await target.revalidateDisplay?.()) ?? 'unavailable')
              : 'unavailable',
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
