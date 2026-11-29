import type { SelectedOverviewSnapshot } from './selectedOverviewSnapshot';
import {
  readOverviewHeartWorkout,
  unavailableOverviewWorkout,
} from './readOverviewHeartWorkout';
import type { WorkoutPeriodResult } from '../../healthkit/workoutPeriodNativeRead';

export type OverviewHeartSnapshot = Readonly<{
  metrics: SelectedOverviewSnapshot['chart']['metrics'];
  workout: WorkoutPeriodResult;
  retire: () => void;
  revalidate?: Awaited<
    ReturnType<typeof readOverviewHeartWorkout>
  >['revalidate'];
}>;

/** Join the ordinary and workout reads once under their parent's generation.
 * Nothing from the group becomes visible until both producers settle. */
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
  signal.addEventListener('abort', retire, { once: true });
  if (signal.aborted) retire();
  const workout = readOverviewHeartWorkout(
    workoutOwner,
    current,
    ordinaryReady,
    now,
  );
  return {
    now,
    async complete(
      metrics: OverviewHeartSnapshot['metrics'],
      enabled: boolean,
    ) {
      // The native HealthKit producer already uses a 15-second deadline. Also
      // bound any preceding local/native startup wait once ordinary data is ready.
      let timeout: ReturnType<typeof setTimeout> | undefined;
      if (enabled) acceptOrdinary(true);
      else retire();
      try {
        const result = enabled
          ? await Promise.race([
              workout,
              new Promise<Awaited<typeof workout>>(resolve => {
                timeout = setTimeout(() => {
                  retire();
                  resolve({ result: unavailableOverviewWorkout });
                }, 15_000);
              }),
            ])
          : { result: unavailableOverviewWorkout };
        return current() && !signal.aborted
          ? {
              metrics,
              workout: result.result,
              revalidate:
                'revalidate' in result ? result.revalidate : undefined,
              retire,
            }
          : undefined;
      } finally {
        clearTimeout(timeout);
      }
    },
  };
}
