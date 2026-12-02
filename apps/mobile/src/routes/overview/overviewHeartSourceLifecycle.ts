import { useEffect } from 'react';
import { AppState } from 'react-native';
import {
  subscribeOverviewHeartRateImportCommitted,
  subscribeWorkoutImportCommitted,
} from '../../healthkit/workoutImportEvents';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../../storage/localDataClearEvents';

type SourceChange = 'sourceCommit' | 'retire';
type Listener = (change: SourceChange) => void;

/** Keep the embedded workout's display triggers with the same mounted owner as the other readings. */
export function createOverviewHeartSourceLifecycle() {
  const listeners = new Set<Listener>();
  return {
    notify(change: SourceChange) {
      for (const listener of listeners) listener(change);
    },
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export type OverviewHeartSourceLifecycle = ReturnType<
  typeof createOverviewHeartSourceLifecycle
>;

export function subscribeOverviewWorkoutSources(
  lifecycle: OverviewHeartSourceLifecycle | undefined,
  readSavedSelection: boolean,
  refresh: () => void,
  retire: () => void,
) {
  if (lifecycle)
    return lifecycle.subscribe(change => {
      if (change === 'sourceCommit') refresh();
      else retire();
    });
  const removeImport = subscribeWorkoutImportCommitted(refresh);
  const removeClear = subscribeLocalDataClear(retire);
  const removeDeletion = subscribeLocalSourceDeletion(
    readSavedSelection ? refresh : retire,
  );
  return () => {
    removeImport();
    removeClear();
    removeDeletion();
  };
}

/** Attach the common Overview read generation to actual committed heart inputs. */
export function subscribeOverviewHeartImports(input: {
  focused: boolean;
  protectedDataLocked: boolean;
  heartSources?: OverviewHeartSourceLifecycle;
  isForeground: () => boolean;
  retry: () => void;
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
    input.heartSources?.notify('sourceCommit');
    if (!input.isForeground() || input.protectedDataLocked) {
      deferredRead.current ??= 0;
      return;
    }
    if (workoutRefreshPending.current) return;
    // A read already in flight cannot present pre-import rows as current.
    if (reads.current > 0) {
      workoutRefreshPending.current = true;
      loadGeneration.current++;
      activeRead.current?.abort();
    } else input.retry();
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
  protectedDataLocked: boolean,
  retry: () => void,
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
        protectedDataLocked,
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
      protectedDataLocked,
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
