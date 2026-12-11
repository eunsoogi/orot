import { useContext } from 'react';
import { useWindowDimensions } from 'react-native';
import { TodayMealsSection } from '../diet/TodayMealsSection';
import { NavigationRootLayoutContext } from '../navigation/navigationRootLayout';
import { DailySummaryEligibilityContext } from './overview/DailySummaryEligibilityContext';
import OverviewRoute from './OverviewRoute';
import type { AppRouteContentProps } from './AppProps';
import type { AppNavigationRoute } from './appNavigationRoute';

/** Connect the dashboard to the existing stack and its independent actions. */
export function AppOverviewRoute({
  active,
  onOpenDiet,
  actions,
  appointmentState,
  nextAppointment,
  loadSavedVisitQuestions,
  discoverManualVisits,
}: Pick<
  AppRouteContentProps,
  | 'actions'
  | 'onOpenDiet'
  | 'appointmentState'
  | 'nextAppointment'
  | 'loadSavedVisitQuestions'
  | 'discoverManualVisits'
> & { readonly active: boolean }) {
  const layout = useContext(NavigationRootLayoutContext);
  const { width, fontScale } = useWindowDimensions();
  const compactMealAction =
    fontScale < 1.45 &&
    (layout.placement === 'right' ? layout.contentWidth >= 535 : width >= 630);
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
        footer={
          onOpenDiet ? (
            <TodayMealsSection
              compact={compactMealAction}
              onOpenDiet={prepare => {
                if (!canOpenFromOverview()) return;
                prepare();
                onOpenDiet();
              }}
            />
          ) : undefined
        }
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
