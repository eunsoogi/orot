import { useCallback, useLayoutEffect, useReducer, useRef } from 'react';
import { AppState } from 'react-native';
import type { NavigationRouteOwnership } from './navigationRouteContracts';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';

/** Separate viewing settled route data from permission to start work.
 * An ordinary lapse in visibility retires action callbacks, not admitted data.
 * Keep lifecycle events separate from data invalidation and OS lock handling. */
export function useRetainedRouteDataAccess(
  active: boolean,
  ownership: NavigationRouteOwnership | undefined,
  invalidate: () => void,
  retire: () => void,
  settled: () => boolean,
  isSelected: () => boolean = () => active,
  keepPending = false,
) {
  const live = useRef({
    active,
    ownership,
    settled,
    isSelected,
  });
  live.current = { active, ownership, settled, isSelected };
  const [accessVersion, refresh] = useReducer((value: number) => value + 1, 0);
  const [, paint] = useReducer((value: number) => value + 1, 0);
  const actionVersion = useRef(0);
  const retireActions = useCallback(() => {
    actionVersion.current++;
  }, []);
  const admittedOwner = useRef(ownership);
  const scopedSync = useRef<(() => void) | undefined>(undefined);
  const ownsData = useCallback(
    () =>
      live.current.ownership === admittedOwner.current &&
      (live.current.ownership?.isRetained?.() ??
        live.current.ownership?.isCurrent()) !== false,
    [],
  );
  const canAccess = useCallback(
    () =>
      live.current.active &&
      ownsData() &&
      live.current.ownership?.isCurrent() !== false &&
      AppState.currentState === 'active',
    [ownsData],
  );
  useLayoutEffect(() => {
    admittedOwner.current = ownership;
    let visible = canAccess();
    let actionVisible = visible && live.current.isSelected();
    const sync = () => {
      const next = canAccess();
      const nextAction = next && live.current.isSelected();
      if (actionVisible && !nextAction) retireActions();
      actionVisible = nextAction;
      if (next === visible) return;
      visible = next;
      if (!keepPending && !live.current.settled()) {
        if (next) refresh();
        else invalidate();
      }
      paint();
    };
    scopedSync.current = sync;
    const routeExists = () =>
      ownership?.isRetained?.() ?? ownership?.isCurrent() ?? true;
    let routeCurrent = routeExists();
    const leave = ownership?.subscribe(() => {
      const next = routeExists();
      if (routeCurrent && !next) {
        // Losing this route is stronger than hiding its retained tab.
        retireActions();
        invalidate();
      }
      routeCurrent = next;
      sync();
    });
    const clear = subscribeLocalDataClear(invalidate);
    const deleted = subscribeLocalSourceDeletion(invalidate);
    const state = AppState.addEventListener('change', sync);
    sync();
    return () => {
      retireActions();
      scopedSync.current = undefined;
      retire();
      leave?.();
      clear();
      deleted();
      state.remove();
    };
  }, [canAccess, invalidate, keepPending, ownership, retire, retireActions]);
  useLayoutEffect(() => scopedSync.current?.());
  const canPresent = () => ownsData() && live.current.settled();
  const canAct = () => canAccess() && live.current.isSelected();
  return {
    accessVersion,
    actionVersion,
    canAccess,
    canPresent,
    canAct,
    ownsData,
  };
}
