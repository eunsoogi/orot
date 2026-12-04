import { useCallback, useLayoutEffect, useReducer, useRef } from 'react';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';

export function useRetainedReportCatalog(
  active: boolean,
  ownership: NavigationRouteOwnership | undefined,
  reset: () => void,
  abort: () => void,
) {
  const [routeRevision, wake] = useReducer((value: number) => value + 1, 0);
  const catalog = useRef<(() => boolean) | undefined>(undefined);
  const route = useRef({ active, ownership });
  route.current = { active, ownership };
  const invalidate = useCallback(() => {
    catalog.current = undefined;
    reset();
  }, [reset]);
  useLayoutEffect(() => {
    invalidate();
    const leave = ownership?.subscribe(() => {
      if (!(ownership.isRetained?.() ?? ownership.isCurrent())) invalidate();
      wake();
    });
    const clear = subscribeLocalDataClear(invalidate);
    const deleted = subscribeLocalSourceDeletion(invalidate);
    return () => {
      abort();
      leave?.();
      clear();
      deleted();
    };
  }, [abort, invalidate, ownership]);
  const admit = useCallback((current?: () => boolean) => {
    if (current?.() === false) return false;
    catalog.current = current;
    return true;
  }, []);
  const ownsRoute = useCallback(
    () =>
      (route.current.ownership?.isRetained?.() ??
        route.current.ownership?.isCurrent()) !== false &&
      catalog.current?.() !== false,
    [],
  );
  const canAccess = useCallback(
    () =>
      route.current.active &&
      route.current.ownership?.isCurrent() !== false &&
      ownsRoute(),
    [ownsRoute],
  );
  return { admit, canAccess, ownsRoute, routeRevision };
}
