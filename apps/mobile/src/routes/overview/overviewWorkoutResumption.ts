import { useEffect, useMemo, type RefObject } from 'react';
import {
  subscribeOverviewHeartRateImportCommitted,
  subscribeWorkoutImportCommitted,
} from '../../healthkit/workoutImportEvents';
import {
  createOverviewHeartGeneration,
  type OverviewHeartWorkoutSnapshot,
} from './overviewHeartGeneration';

/** The workout row can settle and paint before the first chart. A pause then
 * cancels only the chart that is still missing: the painted workout is handed to
 * the resumed read instead of asking HealthKit again. Any other new generation,
 * an import, a new day or a replaced database drops it. */
export function createOverviewWorkoutResumption(
  receipt: RefObject<OverviewHeartWorkoutSnapshot | undefined>,
  loadGeneration: RefObject<number>,
) {
  let held:
    { shown: OverviewHeartWorkoutSnapshot; generation: number } | undefined;
  return {
    /** Call before the pause aborts the read that owns the painted workout. */
    pause() {
      const shown = receipt.current;
      if (shown?.snapshotCurrent?.() === true)
        held = { shown, generation: loadGeneration.current };
      // A second pause can precede the resumed read; its paint is still held.
      else if (held?.shown !== shown) held = undefined;
    },
    /** Follow only the generation that the return itself starts. */
    resume(retry: () => void) {
      const kept =
        held?.generation === loadGeneration.current ? held.shown : undefined;
      retry();
      held = kept && { shown: kept, generation: loadGeneration.current };
    },
    drop() {
      held = undefined;
    },
    begin(
      controller: AbortController,
      current: () => boolean,
      now: Date,
      compatibilityReady: Promise<boolean>,
    ): ReturnType<typeof createOverviewHeartGeneration> {
      const { signal } = controller;
      const shown =
        held?.generation === loadGeneration.current &&
        receipt.current === held.shown &&
        held.shown.recoveryOwnerCurrent?.() === true
          ? held.shown
          : undefined;
      held = undefined;
      if (!shown)
        return createOverviewHeartGeneration(
          signal,
          current,
          now,
          compatibilityReady,
        );
      let retired = false;
      const retire = () => {
        retired = true;
      };
      const resumed: OverviewHeartWorkoutSnapshot = {
        workout: shown.workout,
        answered: shown.answered,
        retire,
        recoveryOwnerCurrent: shown.recoveryOwnerCurrent,
        snapshotCurrent: () =>
          !retired &&
          !signal.aborted &&
          current() &&
          shown.recoveryOwnerCurrent?.() === true,
      };
      // The same paint now belongs to this read, also for a pause right after.
      receipt.current = resumed;
      return { now, retire, settled: Promise.resolve(resumed) };
    },
  };
}

export type OverviewWorkoutResumption = ReturnType<
  typeof createOverviewWorkoutResumption
>;

export function useOverviewWorkoutResumption(
  receipt: RefObject<OverviewHeartWorkoutSnapshot | undefined>,
  loadGeneration: RefObject<number>,
) {
  const resumption = useMemo(
    () => createOverviewWorkoutResumption(receipt, loadGeneration),
    [receipt, loadGeneration],
  );
  // An import while paused starts no generation of its own.
  useEffect(() => {
    const workout = subscribeWorkoutImportCommitted(resumption.drop);
    const heartRate = subscribeOverviewHeartRateImportCommitted(
      resumption.drop,
    );
    return () => {
      workout();
      heartRate();
    };
  }, [resumption]);
  return resumption;
}
