import type { RefObject } from 'react';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import { useRetainedRouteDataAccess } from '../../navigation/useRetainedRouteDataAccess';
import type { holdOverviewSavedReportContinuity } from '../../generatedReports/overviewSavedReportContinuity';

/** Resume both saved Overview report readers through the same positive
 * foreground policy; a missing receipt always follows the ordinary read path. */
export function useOverviewSavedReportAccess(
  active: boolean,
  ownership: NavigationRouteOwnership | undefined,
  invalidate: () => void,
  retire: () => void,
  retained: RefObject<ReturnType<typeof holdOverviewSavedReportContinuity>>,
  actionsCurrent?: () => boolean,
) {
  return useRetainedRouteDataAccess(
    active,
    ownership,
    invalidate,
    retire,
    () => retained.current?.isRetained() === true,
    () => retained.current?.confirmForeground() ?? Promise.resolve(false),
    actionsCurrent,
  );
}
