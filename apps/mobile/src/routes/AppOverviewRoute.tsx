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
  const onOpenHealthData = canOpenFromOverview()
    ? () => pushFromOverview('settings-health-data')
    : undefined;
  return (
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
  );
}
