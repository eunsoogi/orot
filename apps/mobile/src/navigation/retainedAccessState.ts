import { useCallback, useReducer, useRef } from 'react';
import type { AppStateStatus } from 'react-native';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import type { NavigationRouteOwnership } from './navigationRouteContracts';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';

/** Shared version counters and refs for hooks that separate settled data display from action retirement. */
export function useRetainedAccessState(
  ownership: NavigationRouteOwnership | undefined,
) {
  const [accessVersion, refresh] = useReducer((value: number) => value + 1, 0);
  const [, paint] = useReducer((value: number) => value + 1, 0);
  const actionVersion = useRef(0);
  const retireActions = useCallback(() => {
    actionVersion.current++;
  }, []);
  const admittedOwner = useRef(ownership);
  const scopedSync = useRef<(() => void) | undefined>(undefined);
  return {
    accessVersion,
    refresh,
    paint,
    actionVersion,
    retireActions,
    admittedOwner,
    scopedSync,
  };
}

/** Subscribe to route ownership, local data clear/deletion, and app state in canonical order. */
export function subscribeRetainedAccessLifecycle({
  ownership,
  isRouteActive,
  onRouteLost,
  onSync,
  onClear,
  onSourceDeleted,
  onAppStateChange,
  onCleanup,
}: {
  readonly ownership: NavigationRouteOwnership | undefined;
  readonly isRouteActive: () => boolean;
  readonly onRouteLost: () => void;
  readonly onSync: () => void;
  readonly onClear: () => void;
  readonly onSourceDeleted: (
    ...event: Parameters<Parameters<typeof subscribeLocalSourceDeletion>[0]>
  ) => void;
  readonly onAppStateChange: (state: AppStateStatus) => void;
  readonly onCleanup: () => void;
}) {
  let routeCurrent = isRouteActive();
  const leave = ownership?.subscribe(() => {
    const next = isRouteActive();
    if (routeCurrent && !next) {
      // Losing this route is stronger than hiding its retained tab.
      onRouteLost();
    }
    routeCurrent = next;
    onSync();
  });
  const clear = subscribeLocalDataClear(onClear);
  const deleted = subscribeLocalSourceDeletion(onSourceDeleted);
  const state = subscribeToAppStateChanges(onAppStateChange);
  onSync();
  return () => {
    onCleanup();
    leave?.();
    clear();
    deleted();
    state.remove();
  };
}
