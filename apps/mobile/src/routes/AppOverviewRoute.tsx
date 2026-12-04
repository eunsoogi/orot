import { formatDate } from '../i18n';
import OverviewRoute from './OverviewRoute';
import { OverviewQuickActions } from './overview/OverviewQuickActions';
import { useVisitDayQuestionsEntry } from './useVisitDayQuestionsEntry';
import type { AppRouteContentProps } from './AppProps';
import type { AppNavigationRoute } from './appNavigationRoute';

/** Connect the dashboard to the existing stack and its visit target owner. */
export function AppOverviewRoute({
  active,
  actions,
  appointmentState,
  appointmentVerificationPending,
  nextAppointment,
  loadSavedVisitQuestions,
  discoverManualVisits,
}: Pick<
  AppRouteContentProps,
  | 'actions'
  | 'appointmentState'
  | 'appointmentVerificationPending'
  | 'nextAppointment'
  | 'loadSavedVisitQuestions'
  | 'discoverManualVisits'
> & { readonly active: boolean }) {
  const openOverviewPreparation = useVisitDayQuestionsEntry(
    active,
    nextAppointment,
    actions,
  );
  const canOpenFromOverview = () =>
    active && actions.ownership?.isCurrent() !== false;
  const pushFromOverview = (destination: AppNavigationRoute) => {
    if (canOpenFromOverview()) actions.push(destination);
  };
  // The data owner already filters to eligible visits. A failed or
  // pending refresh can retain a visit without re-confirming it.
  const confirmedVisit =
    appointmentState === 'ready' &&
    !appointmentVerificationPending &&
    nextAppointment
      ? nextAppointment
      : null;
  const visitDate = confirmedVisit
    ? formatDate(new Date(confirmedVisit.effectiveAt), {
        month: 'long',
        day: 'numeric',
      })
    : undefined;
  return (
    <OverviewRoute
      appointment={nextAppointment}
      appointmentState={appointmentState}
      quickActions={
        <OverviewQuickActions
          visitDate={visitDate}
          onReview={() => pushFromOverview('recent-records')}
          onVisit={
            confirmedVisit
              ? () =>
                  canOpenFromOverview() &&
                  openOverviewPreparation(confirmedVisit.effectiveAt)
              : () => pushFromOverview('schedule')
          }
          onAsk={() => pushFromOverview('rag-conversation')}
        />
      }
      onPrepareVisit={() => openOverviewPreparation()}
      onOpenSchedule={() => actions.push('schedule')}
      onImportFirstRecord={() => pushFromOverview('medical-document-import')}
      onRecordFirstVisit={() => pushFromOverview('recording')}
      onEditMetricSelection={() =>
        pushFromOverview('overview-metric-selection')
      }
      loadSavedVisitQuestions={loadSavedVisitQuestions}
      discoverManualVisits={discoverManualVisits}
    />
  );
}
