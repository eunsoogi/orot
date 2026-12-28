import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';

export type ApiKeyRouteAction = {
  readonly signal: AbortSignal;
  current(): boolean;
  cancel(): void;
  finish(): void;
};
export type ApiKeyRouteActions = { begin(): ApiKeyRouteAction | undefined };

/** One route-owned action boundary for account connection and explicit report refresh.
 * A retained screen can keep settled values, but navigation retires each pending action
 * before return to the same route could accidentally readmit it. */
export function useApiKeyRouteActions(
  active: boolean,
  ownership?: NavigationRouteOwnership,
): ApiKeyRouteActions {
  const state = useRef({ active, ownership, mounted: false });
  state.current.active = active;
  state.current.ownership = ownership;
  const pending = useRef(new Set<AbortController>());
  const retire = useCallback(() => {
    for (const action of pending.current) action.abort();
    pending.current.clear();
  }, []);
  useLayoutEffect(() => {
    const routeState = state.current;
    routeState.mounted = true;
    const check = () => {
      if (!state.current.active || ownership?.isCurrent() === false) retire();
    };
    const unsubscribe = ownership?.subscribe(check);
    check();
    return () => {
      routeState.mounted = false;
      unsubscribe?.();
      retire();
    };
  }, [ownership, retire]);
  useLayoutEffect(() => {
    if (!active) retire();
  }, [active, retire]);

  return useMemo(
    () => ({
      begin() {
        const captured = state.current.ownership;
        const currentRoute = () =>
          state.current.mounted &&
          state.current.active &&
          state.current.ownership === captured &&
          captured?.isCurrent() !== false;
        if (!currentRoute()) return;
        const controller = new AbortController();
        pending.current.add(controller);
        return {
          signal: controller.signal,
          current: () =>
            !controller.signal.aborted &&
            currentRoute() &&
            pending.current.has(controller),
          cancel: () => {
            controller.abort();
            pending.current.delete(controller);
          },
          finish: () => {
            pending.current.delete(controller);
          },
        };
      },
    }),
    [],
  );
}
