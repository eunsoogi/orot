import { useEffect } from 'react';
import { AppState } from 'react-native';
import {
  subscribeOverviewHeartRateImportCommitted,
  subscribeWorkoutImportCommitted,
} from '../../healthkit/workoutImportEvents';

/** Attach the common Overview read generation to actual committed heart inputs. */
export function subscribeOverviewHeartImports(input: {
  focused: boolean;
  isForeground: () => boolean;
  retry: (cause?: 'committed') => void;
  refs: {
    workoutFocus: { current: boolean };
    workoutRefreshPending: { current: boolean };
    reads: { current: number };
    activeRead: { current: AbortController | undefined };
    loadGeneration: { current: number };
    deferredRead: { current: number | undefined };
  };
}) {
  if (!input.focused) return;
  const {
    workoutFocus,
    workoutRefreshPending,
    reads,
    activeRead,
    loadGeneration,
    deferredRead,
  } = input.refs;
  workoutFocus.current = true;
  const refresh = () => {
    if (!input.isForeground()) {
      deferredRead.current ??= 0;
      return;
    }
    if (workoutRefreshPending.current) return;
    // A read already in flight cannot present pre-import rows as current.
    if (reads.current > 0) {
      workoutRefreshPending.current = true;
      loadGeneration.current++;
      activeRead.current?.abort();
    } else input.retry('committed');
  };
  const removeWorkout = subscribeWorkoutImportCommitted(refresh);
  const removeHeart = subscribeOverviewHeartRateImportCommitted(refresh);
  return () => {
    workoutFocus.current = false;
    workoutRefreshPending.current = false;
    removeWorkout();
    removeHeart();
  };
}

/** Keep read fences attached to the same committed dashboard lifecycle. */
export function useOverviewHeartImports(
  focused: boolean,
  retry: (cause?: 'committed') => void,
  {
    workoutFocus,
    workoutRefreshPending,
    reads,
    activeRead,
    loadGeneration,
    deferredRead,
  }: Parameters<typeof subscribeOverviewHeartImports>[0]['refs'],
) {
  useEffect(
    () =>
      subscribeOverviewHeartImports({
        focused,
        retry,
        isForeground: () => AppState.currentState === 'active',
        refs: {
          workoutFocus,
          workoutRefreshPending,
          reads,
          activeRead,
          loadGeneration,
          deferredRead,
        },
      }),
    [
      focused,
      retry,
      workoutFocus,
      workoutRefreshPending,
      reads,
      activeRead,
      loadGeneration,
      deferredRead,
    ],
  );
}
