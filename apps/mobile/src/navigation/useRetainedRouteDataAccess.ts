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
  const canAccess = useCallback(
    () =>
      live.current.active &&
      live.current.ownership === admittedOwner.current &&
      (live.current.ownership?.isCurrent() ?? true) &&
      AppState.currentState === 'active',
    [],
  );
  useLayoutEffect(() => {
    let visible = false;
    let actionVisible = false;
    admittedOwner.current = ownership;
    const sync = () => {
      const next = canAccess();
      const nextAction = next && live.current.isSelected();
      if (actionVisible && !nextAction) retireActions();
      actionVisible = nextAction;
      if (next === visible) return;
      visible = next;
      if (!next) {
        if (!live.current.settled()) invalidate();
      } else if (!live.current.settled()) refresh();
      paint();
    };
    scopedSync.current = sync;
    let routeCurrent = ownership?.isCurrent() ?? true;
    const leave = ownership?.subscribe(() => {
      const next = ownership.isCurrent();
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
  }, [canAccess, invalidate, ownership, retire, retireActions]);
  useLayoutEffect(() => scopedSync.current?.());
  // Keep the settled body through phase changes while its route still owns it.
  // The native privacy cover and explicit owner/protection retirement still apply.
  const canPresent = () =>
    live.current.ownership === admittedOwner.current &&
    live.current.ownership?.isCurrent() === true &&
    live.current.settled();
  const canAct = () => canAccess() && live.current.isSelected();
  return { accessVersion, actionVersion, canAccess, canPresent, canAct };
}
