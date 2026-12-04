import { useCallback, useLayoutEffect, useReducer, useRef } from 'react';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import type { NavigationRouteOwnership } from './navigationRouteContracts';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';

/** Separate viewing settled route data from permission to start work.
 * An ordinary lapse in visibility retires action callbacks, not admitted data.
 * Foreground return still needs a fresh native protection check, not a reload. */
export function useRetainedRouteDataAccess(
  active: boolean,
  ownership: NavigationRouteOwnership | undefined,
  invalidate: () => void,
  retire: () => void,
  settled: () => boolean,
  confirmForeground: () => Promise<boolean>,
  isSelected: () => boolean = () => active,
) {
  const live = useRef({
    active,
    ownership,
    settled,
    confirmForeground,
    isSelected,
  });
  live.current = { active, ownership, settled, confirmForeground, isSelected };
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
    let actionVisible = false;
    let foreground = AppState.currentState === 'active';
    let probe = 0;
    admittedOwner.current = ownership;
    admittedForeground.current = foreground;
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
    const state = AppState.addEventListener('change', value => {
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
          // Failed reproof with an intact receipt suspends new work only.
          admittedForeground.current = positive || !live.current.settled();
          sync();
        },
        () => {
          if (closed || stamp !== probe || AppState.currentState !== 'active')
            return;
          admittedForeground.current = !live.current.settled();
          sync();
        },
      );
    });
    let stopUnlock: (() => void) | undefined;
    try {
      stopUnlock = conversationExecutionNative()?.subscribe(event => {
        if (
          event.kind === 'protectedData' &&
          event.available &&
          foreground &&
          !admittedForeground.current &&
          !live.current.settled()
        ) {
          // A retired body can start a fresh, independently protected read.
          probe++;
          admittedForeground.current = true;
          sync();
        }
      });
    } catch {
      // Without the native event a return remains subject to ordinary admission.
    }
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
      stopUnlock?.();
    };
  }, [canAccess, invalidate, ownership, retire, retireActions]);
  useLayoutEffect(() => scopedSync.current?.());
  // A settled body can remain visible during phase changes and reproof.
  // The native privacy cover and explicit owner/protection retirement still apply.
  const canPresent = () =>
    live.current.ownership === admittedOwner.current &&
    live.current.ownership?.isCurrent() === true &&
    live.current.settled();
  const canAct = () => canAccess() && live.current.isSelected();
  return { accessVersion, actionVersion, canAccess, canPresent, canAct };
}
