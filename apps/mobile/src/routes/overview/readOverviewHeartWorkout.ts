import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import type {
  PeriodWorkout,
  WorkoutPeriod,
} from '../../healthkit/workoutPeriodCohort';
import { workoutReadDiagnostics } from '../../healthkit/workoutReadDiagnostics';
import type { WorkoutPeriodResult } from '../../healthkit/workoutPeriodNativeRead';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import {
  acquireWorkoutReadEpoch,
  awaitIndependentReadSettlement,
  hasPendingWorkoutMetadata,
} from '../../storage/protectedReadEpoch';
import { awaitOverviewWorkoutStartupPhase } from './awaitOverviewWorkoutStartupPhase';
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
  recoveryOwnerCurrent?: () => boolean;
  recoverWorkoutOnForeground?: () => Promise<Read | undefined>;
  revalidate?: () => Promise<
    | Awaited<
        ReturnType<NonNullable<OverviewWorkoutReadOwner['revalidateDisplay']>>
      >
    | 'retired'
  >;
};
type PreviousWorkoutOwner = Readonly<{
  database: SqlDatabase;
  period: WorkoutPeriod;
  cohort: readonly PeriodWorkout[];
  dataVersion?: number;
  choice: string | null;
}>;
const trace = workoutReadDiagnostics('overview');
const unavailable: Read = { result: unavailableOverviewWorkout };

/** A producer only: the parent supplies its exact owner and publishes the group.
 * The positive device proof, authorized selection and complete cohort remain mandatory. */
export async function readOverviewHeartWorkout(
  abort: AbortController,
  parentCurrent: () => boolean,
  ordinaryReady: Promise<boolean>,
  now: Date,
  previous?: PreviousWorkoutOwner,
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
    const dataVersion = async () =>
      (await database.execute('PRAGMA data_version')).rows[0]?.data_version;
    let priorCohort = previous?.cohort;
    let priorChoice = previous?.choice;
    let originalVersion: number | undefined;
    let preparedForRecovery: boolean | undefined;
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
        originalVersion ??= previous?.dataVersion ?? version;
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
        const { result, nativeUnavailable, explicitNativeRefusal } =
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
        let finalProtection: boolean | undefined;
        const resultCurrent = async () =>
          (!hasPendingWorkoutMetadata(database) || (await settle())) &&
          eligible() &&
          (finalProtection = await confirm()) &&
          (await dataVersion()) === version &&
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
          // An epoch lost before native dispatch cannot spend that recovery.
          preparedForRecovery = recoveredNative;
          if (priorCohort || (await ordinaryReady)) continue;
        }
        // A refused stale epoch only defers reproof to a distinct foreground.
        const mayParkRefusal =
          !validated &&
          finalProtection !== false &&
          !previous &&
          explicitNativeRefusal &&
          target.epoch?.current() === false &&
          owned();
        if (!mayParkRefusal && !validated) return unavailable;
        if (!result || result.status === 'unavailable') {
          const dispatched = cohort.dispatched();
          if (
            !nativeUnavailable ||
            !dispatched?.length ||
            observedChoice === undefined
          )
            return unavailable;
          const dispatchedOwner = {
            database,
            period,
            choice: observedChoice,
            ...(mayParkRefusal ? { dataVersion: version } : {}),
            cohort: dispatched.map(workout => ({ ...workout })),
          };
          let recoveryClaimed = false;
          // Only the mounted parent may consume the receipt after foreground.
          return {
            result: unavailable.result,
            recoveryOwnerCurrent,
            recoverWorkoutOnForeground: async () => {
              if (recoveryClaimed || !owned()) return;
              recoveryClaimed = true;
              if (!(await confirm()) || !liveOwner()) return;
              return await readOverviewHeartWorkout(
                abort,
                parentCurrent,
                Promise.resolve(true),
                now,
                dispatchedOwner,
              );
            },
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
          revalidate: async () => {
            // A retired owner must not be retried as a transient native proof.
            if (!liveOwner()) return 'retired';
            const verdict = (await confirm())
              ? ((await target.revalidateDisplay?.()) ?? 'unavailable')
              : 'unavailable';
            return liveOwner() ? verdict : 'retired';
          },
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
