import { useCallback, useRef, useState, type RefObject } from 'react';
import { AppState } from 'react-native';
import type { OverviewHeartWorkoutSnapshot } from './overviewHeartGeneration';

/** The shared Overview retry can recover only the independently failed workout
 * lane. A retired receipt, changed route, or stale selection cannot publish. */
export function useOverviewWorkoutSectionRetry(
  heart: OverviewHeartWorkoutSnapshot | undefined,
  receipt: RefObject<OverviewHeartWorkoutSnapshot | undefined>,
  revision: RefObject<number>,
  focused: boolean,
  publish: (next: OverviewHeartWorkoutSnapshot) => void,
) {
  const [pending, setPending] = useState<OverviewHeartWorkoutSnapshot>();
  const running = useRef<OverviewHeartWorkoutSnapshot>(undefined);
  const visible = useRef(focused);
  visible.current = focused;
  const start = useCallback(() => {
    const previous = receipt.current;
    if (
      !previous?.retryWorkout ||
      !visible.current ||
      AppState.currentState !== 'active' ||
      running.current === previous
    )
      return false;
    const selected = revision.current;
    const owns = () =>
      visible.current &&
      receipt.current === previous &&
      revision.current === selected &&
      AppState.currentState === 'active';
    running.current = previous;
    setPending(previous);
    previous
      .retryWorkout()
      .then(next => {
        if (!owns()) return;
        if (next) publish(next);
        else if (previous.recoveryOwnerCurrent?.() !== true)
          publish({ workout: previous.workout, retire: previous.retire });
      })
      .finally(() => {
        if (running.current !== previous) return;
        running.current = undefined;
        setPending(undefined);
      })
      .catch(() => undefined);
    return true;
  }, [publish, receipt, revision]);
  return {
    workoutRetry: start,
    workoutRetryPending: pending !== undefined && pending === heart,
  };
}
