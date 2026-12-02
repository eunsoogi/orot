import { useCallback, useMemo } from 'react';
import type { NavigationRouteOwnership } from './navigationRouteContracts';

/** A mounted route can keep its data while another tab covers it. The shell
 * supplies exact retained-route ownership separately from selected-tab actions;
 * neither callback grants permission after the route is retired. */
export function useRetainedRouteOwner(
  route: NavigationRouteOwnership | undefined,
  isSelected: (() => boolean) | undefined,
  ownsRetainedPresentation: (() => boolean) | undefined,
) {
  const actionsCurrent = useCallback(
    () => route?.isCurrent() === true && isSelected?.() === true,
    [route, isSelected],
  );
  const dataCurrent = useCallback(
    () =>
      actionsCurrent() || (!!route && ownsRetainedPresentation?.() === true),
    [actionsCurrent, route, ownsRetainedPresentation],
  );
  const ownership = useMemo(
    () => route && { isCurrent: dataCurrent, subscribe: route.subscribe },
    [route, dataCurrent],
  );
  return { active: dataCurrent(), ownership, dataCurrent, actionsCurrent };
}
