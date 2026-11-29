import { createRecordRepository } from '@orot/storage';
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
    if (!native?.bridgeAvailable || !(await confirm())) return unavailable;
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
    for (let preparation = 0; preparation < 2 && owned(); preparation++) {
      let epoch = acquireWorkoutReadEpoch(database);
      while (!epoch && owned()) {
        if (!(await settle()) || !(await confirm())) return unavailable;
        epoch = acquireWorkoutReadEpoch(database);
      }
      const target: OverviewWorkoutReadOwner = { abort, epoch };
      let retained = false;
      try {
        const eligible = () => owned() && target.epoch?.current() === true;
        if (!eligible()) return unavailable;
        const version = await dataVersion();
        if (typeof version !== 'number' || !Number.isSafeInteger(version))
          return unavailable;
        const repository = createRecordRepository(database);
        const cohort = overviewWorkoutCohortFence();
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
        const { result } = await readOverviewWorkoutChoicePeriod(
          undefined,
          period,
          {
            repository,
            signal,
            current: eligible,
            confirm,
            readSavedSelection: true,
            observeSelection: accepted.observeSelection,
            admitNativeCohort: cohort.admit,
          },
        );
        if (
          !result &&
          !cohort.dispatched() &&
          !eligible() &&
          preparation === 0 &&
          owned()
        ) {
          // The ordinary cold projection can retire the local preparation
          // epoch. Resume it once after the sibling settles, before any
          // HealthKit dispatch; an issued request is never repeated here.
          if (await ordinaryReady) continue;
        }
        if (
          !result ||
          result.status === 'unavailable' ||
          !(await ordinaryReady)
        )
          return unavailable;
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
