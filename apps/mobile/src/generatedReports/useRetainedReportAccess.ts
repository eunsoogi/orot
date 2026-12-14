import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { useCallback, useLayoutEffect, useReducer, useRef } from 'react';
import { AppState } from 'react-native';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';

/** Separate viewing a settled exact local result from permission to start work.
 * An ordinary lapse in visibility retires action callbacks, not admitted data.
 * Foreground return still needs a fresh native protection check, not a reload. */
export function useRetainedReportAccess(
  active: boolean,
  ownership: NavigationRouteOwnership | undefined,
  invalidate: () => void,
  retire: () => void,
  settled: () => boolean,
  confirmForeground: () => Promise<boolean>,
) {
  const live = useRef({ active, ownership, settled, confirmForeground });
  live.current = { active, ownership, settled, confirmForeground };
  const [accessVersion, refresh] = useReducer((value: number) => value + 1, 0);
  const [, paint] = useReducer((value: number) => value + 1, 0);
  const actionVersion = useRef(0);
  const retireActions = useCallback(() => {
    actionVersion.current++;
  }, []);
  const admittedOwner = useRef(ownership);
  const admittedForeground = useRef(AppState.currentState === 'active');
  const scopedSync = useRef<(() => void) | undefined>(undefined);
  const canAccess = useCallback(
    () =>
      live.current.active &&
      live.current.ownership === admittedOwner.current &&
      (live.current.ownership?.isCurrent() ?? true) &&
      admittedForeground.current &&
      AppState.currentState === 'active',
    [],
  );
  useLayoutEffect(() => {
    let closed = false;
    let visible = false;
    let foreground = AppState.currentState === 'active';
    let probe = 0;
    admittedOwner.current = ownership;
    admittedForeground.current = foreground;
    const sync = () => {
      const next = canAccess();
      if (next === visible) return;
      visible = next;
      if (!next) {
        retireActions();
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
        probe++;
        admittedForeground.current = foreground;
        retireActions();
        invalidate();
      }
      routeCurrent = next;
      sync();
    });
    const clear = subscribeLocalDataClear(invalidate);
    const deleted = subscribeLocalSourceDeletion(invalidate);
    const state = subscribeToAppStateChanges(value => {
      const next = value === 'active';
      if (foreground === next) return;
      foreground = next;
      const stamp = ++probe;
      admittedForeground.current = false;
      sync();
      if (!next) return;
      if (!live.current.settled()) {
        admittedForeground.current = true;
        sync();
        return;
      }
      live.current.confirmForeground().then(
        positive => {
          if (closed || stamp !== probe || AppState.currentState !== 'active')
            return;
          if (!positive) invalidate();
          admittedForeground.current = true;
          sync();
        },
        () => {
          if (closed || stamp !== probe || AppState.currentState !== 'active')
            return;
          invalidate();
          admittedForeground.current = true;
          sync();
        },
      );
    });
    sync();
    return () => {
      closed = true;
      retireActions();
      scopedSync.current = undefined;
      retire();
      leave?.();
      clear();
      deleted();
      state.remove();
    };
  }, [canAccess, invalidate, ownership, retire, retireActions]);
  useLayoutEffect(() => scopedSync.current?.(), [active]);
  // This is used only under an exact native shield. It grants no protected
  // read or action while the current scene rechecks native protection.
  const canPresent = () =>
    live.current.ownership === admittedOwner.current &&
    live.current.ownership?.isCurrent() === true &&
    live.current.settled();
  return { accessVersion, actionVersion, canAccess, canPresent };
}
