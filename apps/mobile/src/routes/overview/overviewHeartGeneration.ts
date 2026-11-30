import {
  readOverviewHeartWorkout,
  unavailableOverviewWorkout,
} from './readOverviewHeartWorkout';
import type { WorkoutPeriodResult } from '../../healthkit/workoutPeriodNativeRead';

export type OverviewHeartWorkoutSnapshot = Readonly<{
  workout: WorkoutPeriodResult;
  retire: () => void;
  recoveryOwnerCurrent?: () => boolean;
  recoverWorkoutOnForeground?: () => Promise<
    OverviewHeartWorkoutSnapshot | undefined
  >;
  revalidate?: Awaited<
    ReturnType<typeof readOverviewHeartWorkout>
  >['revalidate'];
}>;

/** Join the ordinary and workout reads once under their parent's generation.
 * Only a producer’s own independently authorized result can be published. */
export function createOverviewHeartGeneration(
  signal: AbortSignal,
  current: () => boolean,
) {
  const now = new Date();
  let acceptOrdinary!: (value: boolean) => void;
  const ordinaryReady = new Promise<boolean>(resolve => {
    acceptOrdinary = resolve;
  });
  const workoutOwner = new AbortController();
  const retire = () => {
    acceptOrdinary(false);
    workoutOwner.abort();
  };
  const ownerRetired = new Promise<undefined>(resolve => {
    const cancel = () => {
      retire();
      resolve(undefined);
    };
    if (signal.aborted) cancel();
    else signal.addEventListener('abort', cancel, { once: true });
  });
  const workout = readOverviewHeartWorkout(
    workoutOwner,
    current,
    ordinaryReady,
    now,
  );
  const snapshotOf = (
    result: Awaited<typeof workout>,
  ): OverviewHeartWorkoutSnapshot => ({
    workout: result.result,
    retire,
    recoveryOwnerCurrent: result.recoveryOwnerCurrent,
    revalidate: result.revalidate,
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
    try {
      const result = await Promise.race([
        workout,
        ownerRetired,
        new Promise<Awaited<typeof workout>>(resolve => {
          timeout = setTimeout(() => {
            retire();
            resolve({ result: unavailableOverviewWorkout });
          }, 15_000);
        }),
      ]);
      return result && current() && !signal.aborted
        ? snapshotOf(result)
        : undefined;
    } finally {
      clearTimeout(timeout);
    }
  };
  return { now, acceptOrdinary, retire, settled: settle() };
}
