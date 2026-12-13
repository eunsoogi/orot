import { observeColdOverview } from '../../appEntry/coldOverviewTrace';
import {
  readOverviewHeartWorkout,
  unavailableOverviewWorkout,
} from './readOverviewHeartWorkout';
import type { WorkoutPeriodResult } from '../../healthkit/workoutPeriodNativeRead';

export type OverviewHeartWorkoutSnapshot = Readonly<{
  workout: WorkoutPeriodResult;
  retire: () => void;
  recoveryOwnerCurrent?: () => boolean;
  snapshotCurrent?: () => boolean;
  timedOut?: boolean;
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
  const ownerRetired = new Promise<undefined>(resolve => {
    const cancel = () => {
      retire();
      resolve(undefined);
    };
    if (signal.aborted) cancel();
    else signal.addEventListener('abort', cancel, { once: true });
  });
  const workout = observeColdOverview(
    'workoutHeart',
    'read',
    () =>
      readOverviewHeartWorkout(
        workoutOwner,
        current,
        now,
        undefined,
        compatibilityReady,
      ),
    read =>
      read.result.status === 'available'
        ? 'ready'
        : read.result.status === 'emptyVisible'
          ? 'verified-empty'
          : 'unavailable',
  );
  const snapshotOf = (
    result: Awaited<typeof workout>,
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
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    try {
      const result = await Promise.race([
        workout,
        ownerRetired,
        new Promise<Awaited<typeof workout>>(resolve => {
          timeout = setTimeout(() => {
            timedOut = true;
            retire();
            resolve({ result: unavailableOverviewWorkout });
          }, 15_000);
        }),
      ]);
      return result && current() && !signal.aborted
        ? timedOut
          ? { ...snapshotOf(result), timedOut: true }
          : snapshotOf(result)
        : undefined;
    } finally {
      clearTimeout(timeout);
    }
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
