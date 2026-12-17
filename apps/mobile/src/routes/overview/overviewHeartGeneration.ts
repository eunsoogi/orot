import { observeColdOverview } from '../../appEntry/coldOverviewTrace';
import {
  readOverviewHeartWorkout,
  unavailableOverviewWorkout,
} from './readOverviewHeartWorkout';
import { boundedOverviewWorkout } from './overviewWorkoutDeadline';
import type { WorkoutPeriodResult } from '../../healthkit/workoutPeriodNativeRead';

export type OverviewHeartWorkoutSnapshot = Readonly<{
  workout: WorkoutPeriodResult;
  retire: () => void;
  recoveryOwnerCurrent?: () => boolean;
  snapshotCurrent?: () => boolean;
  retryWorkout?: () => Promise<OverviewHeartWorkoutSnapshot | undefined>;
  recoverWorkoutOnForeground?: () => Promise<
    OverviewHeartWorkoutSnapshot | undefined
  >;
}>;

/** Join the ordinary and workout reads once under their parent's generation.
 * Only a producer’s own independently authorized result can be published. */
export function createOverviewHeartGeneration(
  signal: AbortSignal,
  current: () => boolean,
  now = new Date(),
  compatibilityReady?: Promise<boolean>,
) {
  const workoutOwner = new AbortController();
  const retire = () => workoutOwner.abort();
  if (signal.aborted) retire();
  else signal.addEventListener('abort', retire, { once: true });
  const workout = observeColdOverview(
    'workoutHeart',
    'read',
    () =>
      boundedOverviewWorkout(workoutOwner, admitted =>
        readOverviewHeartWorkout(
          workoutOwner,
          current,
          now,
          undefined,
          compatibilityReady,
          false,
          admitted,
        ),
      ),
    read =>
      read?.result.status === 'available'
        ? 'ready'
        : read?.result.status === 'emptyVisible'
          ? 'verified-empty'
          : 'unavailable',
  );
  const snapshotOf = (
    result: NonNullable<Awaited<typeof workout>>,
  ): OverviewHeartWorkoutSnapshot => ({
    workout: result.result,
    retire,
    recoveryOwnerCurrent: result.recoveryOwnerCurrent,
    snapshotCurrent: result.snapshotCurrent,
    retryWorkout: result.retryWorkout
      ? async () => {
          const next = await result.retryWorkout?.();
          return next && current() && !signal.aborted
            ? snapshotOf(next)
            : undefined;
        }
      : undefined,
    recoverWorkoutOnForeground: result.recoverWorkoutOnForeground
      ? async () => {
          const next = await result.recoverWorkoutOnForeground?.();
          return next && current() && !signal.aborted
            ? snapshotOf(next)
            : undefined;
        }
      : undefined,
  });
  const settle = async (): Promise<
    OverviewHeartWorkoutSnapshot | undefined
  > => {
    const result = await workout;
    if (!current() || signal.aborted) return;
    return result
      ? snapshotOf(result)
      : { workout: unavailableOverviewWorkout, retire };
  };
  return { now, retire, settled: settle() };
}

/** A compatibility projection sharing the writer connection can hold admission. */
export function createCompatibilityWorkoutGate(signal: AbortSignal) {
  let accept!: (selected: boolean) => void;
  const ready = new Promise<boolean>(resolve => {
    accept = resolve;
    signal.addEventListener('abort', () => resolve(false), { once: true });
  });
  return { ready, accept };
}
