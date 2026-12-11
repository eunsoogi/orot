import { useCallback, useMemo, useRef } from 'react';
import type {
  NavigationRouteOwnership,
  RetainedRouteActionAuthority,
} from './navigationRouteContracts';

/** A mounted route can keep its data while another tab covers it. The shell
 * supplies exact retained-route ownership separately from selected-tab actions;
 * neither callback grants permission after the route is retired. */
export function useRetainedRouteOwner(
  route: NavigationRouteOwnership | undefined,
  isSelected:
    ((() => boolean) & { routeOwnsDraft?: () => boolean }) | undefined,
  ownsRetainedPresentation: (() => boolean) | undefined,
) {
  const execute = useCallback(
    () => route?.isCurrent() === true && isSelected?.() === true,
    [route, isSelected],
  );
  const presentationCurrent = useCallback(
    () =>
      route?.isCurrent() === true &&
      (isSelected?.routeOwnsDraft ?? isSelected)?.() === true,
    [route, isSelected],
  );
  const actionsCurrent: RetainedRouteActionAuthority = useMemo(
    () => Object.assign(() => execute(), { presentationCurrent }),
    [execute, presentationCurrent],
  );
  const admitted = useRef<NavigationRouteOwnership | undefined>(undefined);
  const dataCurrent = useCallback(() => {
    if (!route) return false;
    if (execute() || ownsRetainedPresentation?.() === true) {
      admitted.current = route;
      return true;
    }
    // Phase-free selection may retain an admitted route, never start a cold read.
    return admitted.current === route && presentationCurrent();
  }, [execute, presentationCurrent, route, ownsRetainedPresentation]);
  const ownership = useMemo(
    () => route && { isCurrent: dataCurrent, subscribe: route.subscribe },
    [route, dataCurrent],
  );
  return { active: dataCurrent(), ownership, dataCurrent, actionsCurrent };
}
