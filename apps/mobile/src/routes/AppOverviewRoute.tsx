import { useContext } from 'react';
import { useWindowDimensions } from 'react-native';
import { TodayMealsSection } from '../diet/TodayMealsSection';
import { NavigationRootLayoutContext } from '../navigation/navigationRootLayout';
import { DailySummaryEligibilityContext } from './overview/DailySummaryEligibilityContext';
import {
  OverviewRecentChangesOpen,
  OverviewRecentChangesRegistration,
  type OpenOverviewRecentChanges,
} from './overview/overviewRecentChangesRegistration';
import OverviewRoute from './OverviewRoute';
import type { AppRouteContentProps } from './AppProps';
import type { AppNavigationRoute } from './appNavigationRoute';

/** Connect the dashboard to the existing stack and its independent actions. */
export function AppOverviewRoute({
  active,
  ownsHomeEntry,
  onOpenDiet,
  actions,
  appointmentState,
  nextAppointment,
  loadSavedVisitQuestions,
  discoverManualVisits,
}: Pick<
  AppRouteContentProps,
  | 'actions'
  | 'ownsHomeEntry'
  | 'onOpenDiet'
  | 'appointmentState'
  | 'nextAppointment'
  | 'loadSavedVisitQuestions'
  | 'discoverManualVisits'
> & { readonly active: boolean }) {
  const layout = useContext(NavigationRootLayoutContext);
  const recentChanges = useContext(OverviewRecentChangesRegistration);
  const { width, fontScale } = useWindowDimensions();
  // A fold can update the RN window before the native rail measurement.
  // Clamp the prior content lane to what fits beside the rail in this frame.
  const canFitCompactMealAction =
    layout.placement === 'right'
      ? Math.min(
          layout.contentWidth,
          width - layout.reservedRightWidth - (layout.reservedLeftWidth ?? 0),
        ) >= 535
      : width >= 630;
  const compactMealAction = fontScale < 1.45 && canFitCompactMealAction;
  const canOpenFromOverview = () =>
    active && actions.ownership?.isCurrent() !== false;
  // Recheck ownership at press time, even for the empty visit link.
  const pushFromOverview = (destination: AppNavigationRoute) => {
    if (canOpenFromOverview()) actions.push(destination);
  };
  // Daily only offers its fallback when the health heading has no equivalent action.
  const onOpenHealthData = canOpenFromOverview()
    ? () => pushFromOverview('settings-privacy')
    : undefined;
  const openRecentChanges: OpenOverviewRecentChanges | null = recentChanges
    ? (value, current) => {
        void recentChanges.open(
          actions.route,
          value,
          () =>
            current() && canOpenFromOverview() && ownsHomeEntry?.() !== false,
        );
      }
    : null;
  return (
    <OverviewRecentChangesOpen.Provider value={openRecentChanges}>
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
          onOpenSchedule={() => {
            if (ownsHomeEntry?.() !== false) pushFromOverview('schedule');
          }}
          onEditMetricSelection={() =>
            pushFromOverview('overview-metric-selection')
          }
          loadSavedVisitQuestions={loadSavedVisitQuestions}
          discoverManualVisits={discoverManualVisits}
        />
      </DailySummaryEligibilityContext.Provider>
    </OverviewRecentChangesOpen.Provider>
  );
}
