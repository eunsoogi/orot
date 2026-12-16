import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { useCallback, useLayoutEffect, useReducer, useRef } from 'react';
import { AppState } from 'react-native';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
  sourceDeletionDetailsInDispatch,
} from '../storage/localDataClearEvents';

/** Observe ownership directly: controller Back can end access before focus rerenders. */
export function useGeneratedReportAccess(
  active: boolean,
  ownership: NavigationRouteOwnership | undefined,
  invalidate: () => void,
  abort: () => void,
  retainOnBlur: boolean,
  suspend: () => void,
  onOrdinaryCover?: () => void,
  onHealthSourceChange?: () => void,
) {
  const live = useRef({ active, ownership });
  live.current = { active, ownership };
  const locked = useRef(false);
  const foreground = useRef(AppState.currentState === 'active');
  const [accessVersion, wake] = useReducer((version: number) => version + 1, 0);
  const canAccess = useCallback(
    () =>
      live.current.active &&
      !locked.current &&
      foreground.current &&
      AppState.currentState === 'active' &&
      (live.current.ownership?.isCurrent() ?? true),
    [],
  );

  useLayoutEffect(() => {
    if (retainOnBlur) invalidate();
  }, [invalidate, ownership, retainOnBlur]);

  useLayoutEffect(() => {
    foreground.current = AppState.currentState === 'active';
    // Old rows cannot survive replacement of the route's ownership object.
    if (!retainOnBlur) (onOrdinaryCover ?? invalidate)();
    let ready = canAccess();
    const sync = (appTransition = false) => {
      const next = canAccess();
      if (ready === next) return;
      ready = next;
      if (!next) {
        if (appTransition) suspend();
        else if (onOrdinaryCover) onOrdinaryCover();
        else if (retainOnBlur && foreground.current) abort();
        else invalidate();
      }
      wake();
    };
    const leave = ownership?.subscribe(() => {
      // Losing the actual route while suspended must disarm any pending return.
      if (!ready && !ownership.isCurrent()) (onOrdinaryCover ?? invalidate)();
      sync();
    });
    const clear = subscribeLocalDataClear(invalidate);
    const deleted = subscribeLocalSourceDeletion(origin => {
      if (origin !== 'healthkit') return invalidate();
      if (sourceDeletionDetailsInDispatch()?.recentCatalogUnchanged) return;
      (onHealthSourceChange ?? invalidate)();
    });
    const appState = subscribeToAppStateChanges(value => {
      foreground.current = value === 'active';
      sync(true);
    });
    const protection = createNativeProtectedDataWitness()?.subscribeToLoss(
      () => {
        locked.current = true;
        sync(true);
      },
      () => {
        locked.current = false;
        sync(true);
      },
    );
    return () => {
      abort();
      leave?.();
      clear();
      deleted();
      appState.remove();
      protection?.();
    };
  }, [
    abort,
    active,
    canAccess,
    invalidate,
    ownership,
    retainOnBlur,
    suspend,
    onOrdinaryCover,
    onHealthSourceChange,
  ]);

  return { accessVersion, canAccess };
}
