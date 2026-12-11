import { DailySummaryEligibilityContext } from './overview/DailySummaryEligibilityContext';
import OverviewRoute from './OverviewRoute';
import type { AppRouteContentProps } from './AppProps';
import type { AppNavigationRoute } from './appNavigationRoute';

/** Connect the dashboard to the existing stack and its independent actions. */
export function AppOverviewRoute({
  active,
  actions,
  appointmentState,
  nextAppointment,
  loadSavedVisitQuestions,
  discoverManualVisits,
}: Pick<
  AppRouteContentProps,
  | 'actions'
  | 'appointmentState'
  | 'nextAppointment'
  | 'loadSavedVisitQuestions'
  | 'discoverManualVisits'
> & { readonly active: boolean }) {
  const canOpenFromOverview = () =>
    active && actions.ownership?.isCurrent() !== false;
  const pushFromOverview = (destination: AppNavigationRoute) => {
    if (canOpenFromOverview()) actions.push(destination);
  };
  // Daily only offers its fallback when the health heading has no equivalent action.
  const onOpenHealthData = canOpenFromOverview()
    ? () => pushFromOverview('settings-health-data')
    : undefined;
  return (
    <DailySummaryEligibilityContext.Provider value={{ onOpenHealthData }}>
      <OverviewRoute
        appointment={nextAppointment}
        appointmentState={appointmentState}
        onConnectHealthData={onOpenHealthData}
        onOpenSchedule={() => actions.push('schedule')}
        onEditMetricSelection={() =>
          pushFromOverview('overview-metric-selection')
        }
        loadSavedVisitQuestions={loadSavedVisitQuestions}
        discoverManualVisits={discoverManualVisits}
      />
    </DailySummaryEligibilityContext.Provider>
  );
}
