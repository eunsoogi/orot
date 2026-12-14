import { useEffect, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import {
  appointmentRepositoryOwnerKey,
  isCurrentAppointmentRepository,
} from '../storage/appointmentRepositoryOwner';
import AppointmentsScreen from '../appointments/AppointmentsScreen';
import { AppText } from '../layout/AppText';
import { PageHeading } from '../layout/PageHeading';
import { pageHeadingStyles } from '../layout/pageHeadingPresentation';
import { NavigationRouteScrollView } from '../navigation/NavigationRouteScrollView';
import { RouteLoadError } from './RouteLoadError';
import { t } from '../i18n';
import { useAppointmentReminderRuntime } from '../appointmentReminders/AppointmentReminderContext';
import type { AppRouteContentProps } from './AppProps';
import { appSpacing } from '../layout/appSpacing';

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
    const phase = subscribeToAppStateChanges(value => {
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
        initialReminderTarget={reminderTarget}
        active={active}
        repository={appointmentRepository}
        onAppointmentsChanged={() => refreshAppointments()}
      />
    );
  if (appointmentState !== 'failed')
    return (
      <NavigationRouteScrollView>
        {/* Loading keeps the page's Settings title and gutter. */}
        <View style={styles.loading}>
          <PageHeading testID="appointment-repository-loading-title">
            {t('appointments.title')}
          </PageHeading>
          <AppText
            accessibilityLiveRegion="polite"
            testID="appointment-repository-loading"
          >
            {t('appointments.loading')}
          </AppText>
        </View>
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

const styles = StyleSheet.create({
  loading: { gap: appSpacing.md, ...pageHeadingStyles.inset },
});
