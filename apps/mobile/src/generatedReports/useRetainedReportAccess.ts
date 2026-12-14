import { useCallback, useLayoutEffect, useRef } from 'react';
import { AppState } from 'react-native';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import {
  subscribeRetainedAccessLifecycle,
  useRetainedAccessState,
} from '../navigation/retainedAccessState';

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
  const {
    accessVersion,
    refresh,
    paint,
    actionVersion,
    retireActions,
    admittedOwner,
    scopedSync,
  } = useRetainedAccessState(ownership);
  const admittedForeground = useRef(AppState.currentState === 'active');
  const canAccess = useCallback(
    () =>
      live.current.active &&
      live.current.ownership === admittedOwner.current &&
      (live.current.ownership?.isCurrent() ?? true) &&
      admittedForeground.current &&
      AppState.currentState === 'active',
    [admittedOwner],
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
    return subscribeRetainedAccessLifecycle({
      ownership,
      isRouteActive: () => ownership?.isCurrent() ?? true,
      onRouteLost: () => {
        probe++;
        admittedForeground.current = foreground;
        retireActions();
        invalidate();
      },
      onSync: sync,
      onClear: invalidate,
      onSourceDeleted: invalidate,
      onAppStateChange: value => {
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
      },
      onCleanup: () => {
        closed = true;
        retireActions();
        scopedSync.current = undefined;
        retire();
      },
    });
  }, [
    admittedOwner,
    canAccess,
    invalidate,
    ownership,
    paint,
    refresh,
    retire,
    retireActions,
    scopedSync,
  ]);
  useLayoutEffect(() => scopedSync.current?.(), [active, scopedSync]);
  // This is used only under an exact native shield. It grants no protected
  // read or action while the current scene rechecks native protection.
  const canPresent = () =>
    live.current.ownership === admittedOwner.current &&
    live.current.ownership?.isCurrent() === true &&
    live.current.settled();
  return { accessVersion, actionVersion, canAccess, canPresent };
}
