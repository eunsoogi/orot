import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import { useRetainedRouteDataAccess } from '../../navigation/useRetainedRouteDataAccess';

/** Keep a settled Overview read mounted while ordinary navigation retires actions. */
export function useOverviewSavedReportAccess(
  active: boolean,
  ownership: NavigationRouteOwnership | undefined,
  invalidate: () => void,
  retire: () => void,
  settled: () => boolean,
  actionsCurrent?: () => boolean,
) {
  return useRetainedRouteDataAccess(
    active,
    ownership,
    invalidate,
    retire,
    settled,
    actionsCurrent,
    true,
  );
}
