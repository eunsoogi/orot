import type { OverviewHeartWorkoutSnapshot } from './overviewHeartGeneration';
import { createOverviewForegroundRecovery } from './overviewForegroundReadPolicy';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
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

/** Reconcile both foreground signals. A settled panel reuses unchanged data;
 * only unfinished or invalidated work can request a fresh protected read. */
export function useOverviewProtectedParentActivity(input: {
  focused: boolean;
  protectedDataLocked: boolean;
  loadGeneration: { current: number };
  activeRead: { current: AbortController | undefined };
  heartReceipt: { current: OverviewHeartWorkoutSnapshot | undefined };
  deferredRead: { current: number | undefined };
  retry: () => void;
  clearSnapshot: () => void;
  reportUnavailable: () => void;
  setProtectedDataLocked: (locked: boolean) => void;
}) {
  const {
    focused,
    protectedDataLocked,
    loadGeneration,
    activeRead,
    heartReceipt,
    deferredRead,
    retry,
    clearSnapshot,
    reportUnavailable,
    setProtectedDataLocked,
  } = input;
  const locked = useRef(protectedDataLocked);
  locked.current = protectedDataLocked;
  useEffect(() => {
    const native = conversationExecutionNative();
    let sawLock = locked.current;
    let resumed = false;
    let parked = false;
    let phaseRevision = 0;
    let mounted = true;
    const recovery = createOverviewForegroundRecovery();
    const foreground = () =>
      AppState.currentState === 'active' &&
      (native?.currentPhase?.() ?? 'active') === 'active';
    const phaseChanged = (phase: string) => {
      if (!focused || sawLock) return;
      if (phase === 'inactive' || phase === 'background') {
        resumed = false;
        recovery.pause();
        phaseRevision++;
        parked = true;
        if (activeRead.current) {
          deferredRead.current ??= 0;
          activeRead.current.abort();
          activeRead.current = undefined;
        }
      } else if (phase === 'active' && !resumed && foreground()) {
        if (deferredRead.current !== undefined) {
          recovery.clear();
          resumed = true;
          parked = false;
          retry();
        } else if (recovery.resume()) {
          resumed = true;
          parked = false;
        } else if (parked && heartReceipt.current?.revalidate) {
          resumed = true;
          parked = false;
          const receipt = heartReceipt.current;
          const generation = loadGeneration.current;
          const revision = phaseRevision;
          const stillOwned = () =>
            mounted && generation === loadGeneration.current && !sawLock;
          const finish = (
            verdict: Awaited<
              ReturnType<NonNullable<typeof receipt.revalidate>>
            >,
          ) => {
            if (
              verdict === 'unchanged' ||
              receipt !== heartReceipt.current ||
              !stillOwned() ||
              revision !== phaseRevision ||
              !foreground()
            )
              return;
            // Withhold old data; an inconclusive workout receipt cannot
            // permanently strand all the cards in loading.
            clearSnapshot();
            if (verdict === 'changed') retry();
            else if (verdict === 'unavailable') {
              recovery.request({
                current: () =>
                  stillOwned() &&
                  foreground() &&
                  receipt.recoveryOwnerCurrent?.() === true,
                confirm: () => native?.protectedDataAvailable(),
                retry,
                reportUnavailable,
              });
            }
          };
          receipt.revalidate!().then(finish, () => finish('unavailable'));
        }
      }
    };
    const app = AppState.addEventListener('change', phaseChanged);
    const unsubscribe = native?.bridgeAvailable
      ? native.subscribe(event => {
          if (event.kind === 'phase' || event.kind === 'foreground') {
            phaseChanged(native.currentPhase?.() ?? 'unknown');
          } else if (event.kind === 'protectedData') {
            if (!event.available) {
              sawLock = true;
              recovery.clear();
              loadGeneration.current++;
              clearSnapshot();
            } else if (sawLock) {
              sawLock = false;
              retry();
            }
            setProtectedDataLocked(!event.available);
          }
        })
      : undefined;
    return () => {
      mounted = false;
      recovery.clear();
      app.remove();
      unsubscribe?.();
    };
  }, [
    focused,
    loadGeneration,
    activeRead,
    heartReceipt,
    deferredRead,
    retry,
    clearSnapshot,
    reportUnavailable,
    setProtectedDataLocked,
  ]);
}
