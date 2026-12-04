import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import {
  appointmentRepositoryOwnerKey,
  isCurrentAppointmentRepository,
} from '../storage/appointmentRepositoryOwner';
import AppointmentsScreen from '../appointments/AppointmentsScreen';
import { AppText } from '../layout/AppText';
import { NavigationRouteScrollView } from '../navigation/NavigationRouteScrollView';
import { RouteLoadError } from './RouteLoadError';
import { t } from '../i18n';
import { useAppointmentReminderRuntime } from '../appointmentReminders/AppointmentReminderContext';
import type { AppRouteContentProps } from './AppProps';

/** Keep appointment management bound to the current repository owner. */
export function AppointmentManagementRoute({
  actions,
  active,
  appointmentRepository,
  appointmentState,
  refreshAppointments,
}: Pick<
  AppRouteContentProps,
  | 'actions'
  | 'appointmentRepository'
  | 'appointmentState'
  | 'refreshAppointments'
> & { active: boolean }) {
  const reminderTarget = useAppointmentReminderRuntime()?.targets.get(
    actions.route.key,
  );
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
  if (
    appointmentRepository &&
    isCurrentAppointmentRepository(appointmentRepository)
  )
    return (
      <AppointmentsScreen
        key={appointmentRepositoryOwnerKey(appointmentRepository)}
        fullNavigationLane
        initialAppointmentId={reminderTarget?.appointmentId}
        active={active}
        repository={appointmentRepository}
        onAppointmentsChanged={() => refreshAppointments()}
      />
    );
  if (appointmentState !== 'failed')
    return (
      <NavigationRouteScrollView>
        <AppText accessibilityRole="header">{t('appointments.title')}</AppText>
        <AppText
          accessibilityLiveRegion="polite"
          testID="appointment-repository-loading"
        >
          {t('appointments.loading')}
        </AppText>
      </NavigationRouteScrollView>
    );
  return (
    <RouteLoadError
      title={t('appointments.title')}
      message={t('appointments.openError')}
      onRetry={() => refreshAppointments()}
    />
  );
}
