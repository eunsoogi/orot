import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import {
  appointmentRepositoryOwnerKey,
  isCurrentAppointmentRepository,
} from '../storage/appointmentRepositoryOwner';
import AppointmentsScreen from '../appointments/AppointmentsScreen';
import { RouteLoadError } from './RouteLoadError';
import { t } from '../i18n';
import { useAppointmentReminderRuntime } from '../appointmentReminders/AppointmentReminderContext';
import { AppointmentPreparationRoute } from '../appointmentReminders/AppointmentPreparationRoute';
import { VisitDayQuestionsRoute } from './VisitDayQuestionsRoute';
import type { AppRouteContentProps } from './AppProps';

/** Push the workspace with the appointment selected by the current route. */
function useOpenAppointmentPreparation(
  actions: AppRouteContentProps['actions'],
) {
  const runtime = useAppointmentReminderRuntime();
  return (id: string) => {
    if (!runtime || actions.ownership?.isCurrent() === false) return;
    const route = actions.push('appointment-preparation');
    if (route) runtime.overviewPreparationTargets.set(route.key, id);
  };
}

/** Notification preparation and the local visit-day reader keep separate purposes. */
export function AppointmentQuestionRoutes({
  actions,
  loadSavedVisitQuestions,
}: Pick<AppRouteContentProps, 'actions' | 'loadSavedVisitQuestions'>) {
  const runtime = useAppointmentReminderRuntime();
  const openPreparation = useOpenAppointmentPreparation(actions);
  if (actions.route.name === 'visit-day-questions')
    return (
      <VisitDayQuestionsRoute
        routeKey={actions.route.key}
        loadSavedQuestions={loadSavedVisitQuestions}
        onOpenPreparation={() => {
          const id = runtime?.overviewPreparationTargets.get(actions.route.key);
          if (id) openPreparation(id);
        }}
      />
    );
  return (
    <AppointmentPreparationRoute
      routeKey={actions.route.key}
      loadSavedQuestions={loadSavedVisitQuestions}
      onOpenSchedule={() => {
        actions.push('schedule');
      }}
    />
  );
}

/** Open the workspace from current or historical appointments in the normal schedule. */
export function AppointmentManagementRoute({
  actions,
  active,
  appointmentRepository,
  refreshAppointments,
}: Pick<
  AppRouteContentProps,
  'actions' | 'appointmentRepository' | 'refreshAppointments'
> & { active: boolean }) {
  const openPreparation = useOpenAppointmentPreparation(actions);
  const [, recheckOwner] = useState(0);
  useEffect(() => {
    if (!active || !appointmentRepository) return;
    let refreshing = false;
    const check = () => {
      if (isCurrentAppointmentRepository(appointmentRepository)) return;
      recheckOwner(value => value + 1);
      if (refreshing) return;
      refreshing = true;
      refreshAppointments()
        .catch(() => undefined)
        .finally(() => {
          refreshing = false;
        });
    };
    const phase = AppState.addEventListener('change', value => {
      if (value === 'active') check();
    });
    if (AppState.currentState === 'active') check();
    return () => phase.remove();
  }, [active, appointmentRepository, refreshAppointments]);
  return appointmentRepository &&
    isCurrentAppointmentRepository(appointmentRepository) ? (
    <AppointmentsScreen
      key={appointmentRepositoryOwnerKey(appointmentRepository)}
      fullNavigationLane
      active={active}
      repository={appointmentRepository}
      onOpenPreparation={active ? openPreparation : undefined}
      onAppointmentsChanged={() => refreshAppointments()}
    />
  ) : (
    <RouteLoadError
      title={t('appointments.title')}
      message={t('appointments.openError')}
      onRetry={() => refreshAppointments()}
    />
  );
}
