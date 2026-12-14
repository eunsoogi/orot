import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { useCallback, useLayoutEffect, useReducer, useRef } from 'react';
import { AppState } from 'react-native';
import type {
  NavigationRouteOwnership,
  RetainedRouteActionAuthority,
} from './navigationRouteContracts';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';

/** Separate viewing settled route data from permission to start work.
 * Data access follows only route ownership. App lifecycle (inactive,
 * background, app switcher, device lock) is not a data event: it neither
 * hides loaded content nor re-reads settled data. A display that is not
 * settled on return (a first read still pending, or an owner that reports a
 * changed database) reads again. Actual local data clears and route retirement invalidate.
 * A committed source deletion calls `sourceDeleted`, which defaults to
 * `invalidate`; owners that can refresh in place pass their own handler.
 * Starting work is separate: an action callback captured before the app left
 * the foreground is retired and cannot run later. That touches no data. */
export function useRetainedRouteDataAccess(
  active: boolean,
  ownership: NavigationRouteOwnership | undefined,
  invalidate: () => void,
  retire: () => void,
  settled: () => boolean,
  isSelected: RetainedRouteActionAuthority = () => active,
  keepPending = false,
  sourceDeleted?: (
    ...event: Parameters<Parameters<typeof subscribeLocalSourceDeletion>[0]>
  ) => void,
) {
  const live = useRef({
    active,
    ownership,
    settled,
    isSelected,
    sourceDeleted,
  });
  live.current = { active, ownership, settled, isSelected, sourceDeleted };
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
      live.current.ownership?.isCurrent() !== false,
    [ownsData],
  );
  useLayoutEffect(() => {
    admittedOwner.current = ownership;
    let visible = canAccess();
    let actionVisible =
      visible &&
      live.current.isSelected() &&
      AppState.currentState === 'active';
    const sync = () => {
      const next = canAccess();
      const nextAction =
        next && live.current.isSelected() && AppState.currentState === 'active';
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
    const deleted = subscribeLocalSourceDeletion((...event) => {
      const handle = live.current.sourceDeleted;
      if (handle) handle(...event);
      else invalidate();
    });
    // Lifecycle only retires actions and repaints, so in-memory owner checks
    // (for example a database replaced while away) apply on return. Settled
    // data is never re-read; only a display whose owner reports it unsettled
    // reloads, because its data actually changed.
    const phase = subscribeToAppStateChanges(() => {
      sync();
      if (
        !keepPending &&
        AppState.currentState === 'active' &&
        canAccess() &&
        !live.current.settled()
      )
        refresh();
      paint();
    });
    sync();
    return () => {
      retireActions();
      scopedSync.current = undefined;
      retire();
      leave?.();
      clear();
      deleted();
      phase.remove();
    };
  }, [canAccess, invalidate, keepPending, ownership, retire, retireActions]);
  useLayoutEffect(() => scopedSync.current?.());
  const canPresent = () => ownsData() && live.current.settled();
  // Keep the same visual affordance when only the native process phase changes.
  const canPresentAction = () =>
    canAccess() &&
    (live.current.isSelected.presentationCurrent ?? live.current.isSelected)();
  const canAct = () =>
    canAccess() &&
    live.current.isSelected() &&
    AppState.currentState === 'active';
  const versionAtRender = actionVersion.current;
  // A delayed callback must not cross an intervening foreground/route retirement.
  const canActForCurrentRender = () =>
    versionAtRender === actionVersion.current && canAct();
  return {
    accessVersion,
    actionVersion,
    canAccess,
    canPresent,
    canPresentAction,
    canAct,
    canActForCurrentRender,
    ownsData,
  };
}
