import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import type { AiFeatureServices } from '../aiFeatures/integration/featureServices';
import { AppText } from '../layout/AppText';
import { AppButton } from '../layout/AppButton';
import { useNavigationRouteActions } from '../navigation/useNavigationRouteActions';
import { appColors } from '../layout/appColors';
import { NavigationRouteScrollView } from '../navigation/NavigationRouteScrollView';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { formatDateTime, t } from '../i18n';
import { useAppointmentPreparation } from './useAppointmentPreparation';
import {
  AppointmentPreparationSnapshotSurface,
  hasAppointmentPreparationSnapshotSurface,
} from './AppointmentPreparationSnapshotSurface';
import { appointmentStartTime } from '../calendar/appointmentTime';
import { useAppointmentReminderRuntime } from './AppointmentReminderContext';

/** A tap opens preparation for this visit, even when another visit is sooner.
 * Only reviewed local questions are read; opening a notification never starts inference.
 */
export function AppointmentPreparationRoute({
  routeKey,
  loadSavedQuestions,
  onOpenSchedule,
}: {
  readonly routeKey: string;
  readonly loadSavedQuestions?: AiFeatureServices['loadSavedVisitQuestions'];
  readonly onOpenSchedule?: () => void;
}) {
  const runtime = useAppointmentReminderRuntime();
  const focused = useIsFocused();
  useNavigationLeaveStateRegistration({
    canLeave: true,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  });
  const [coverageGeneration, setCoverageGeneration] = useState<number>();
  const onLocalized = useCallback((generation: number) => {
    setCoverageGeneration(previous => Math.max(previous ?? 0, generation));
  }, []);
  const { state, error, retry } = useAppointmentPreparation({
    routeKey,
    loadSavedQuestions,
    coverageGeneration,
    retainOnResume: hasAppointmentPreparationSnapshotSurface,
    focused,
    runtime,
  });
  const hasDock = useNavigationRouteActions(
    error
      ? [
          {
            id: 'retry-appointment-preparation',
            label: t('appointments.preparation.retry'),
            accessibilityLabel: t('appointments.preparation.retry'),
            testID: 'appointment-preparation-retry',
            systemImageName: 'arrow.clockwise',
            onPress: retry,
          },
        ]
      : [],
  );
  return (
    <NavigationRouteScrollView>
      <AppointmentPreparationSnapshotSurface
        style={styles.container}
        testID="appointment-preparation"
        onLocalized={onLocalized}
        presentationGeneration={state?.coverageGeneration}
      >
        <AppText accessibilityRole="header" style={styles.title}>
          {t('appointments.preparation.preparationTitle')}
        </AppText>
        {error ? (
          <>
            <AppText accessibilityRole="alert">
              {t('appointments.preparation.changed')}
            </AppText>
            {!hasDock ? (
              <AppButton
                title={t('appointments.preparation.retry')}
                onPress={retry}
              />
            ) : null}
          </>
        ) : state ? (
          <>
            <AppText>
              {state.appointment.clinicLabel ??
                state.appointment.reason ??
                t('appointments.preparation.untitled')}
            </AppText>
            <AppText>
              {formatDateTime(
                new Date(appointmentStartTime(state.appointment)),
              )}
            </AppText>
            {state.appointment.note ? (
              <AppText>{state.appointment.note}</AppText>
            ) : null}
            <AppText accessibilityRole="header">
              {t('appointments.preparation.savedQuestions')}
            </AppText>
            {state.saved.status === 'error' ? (
              <AppText accessibilityRole="alert">{state.saved.message}</AppText>
            ) : (
              <>
                {state.saved.questions.length === 0 ? (
                  <AppText>{t('appointments.preparation.noQuestions')}</AppText>
                ) : (
                  state.saved.questions.map((question, index) => (
                    <View key={index}>
                      <AppText>{question.questionText}</AppText>
                      <AppText>{question.rationale}</AppText>
                    </View>
                  ))
                )}
                {state.saved.restorationNotice ? (
                  <AppText>{state.saved.restorationNotice}</AppText>
                ) : null}
              </>
            )}
            <AppText>{t('appointments.preparation.prepareRecords')}</AppText>
            {runtime?.overviewPreparationTargets.has(routeKey) ? (
              <>
                <AppText testID="overview-preparation-unsupported">
                  {t('appointments.preparation.unsupportedGeneration')}
                </AppText>
                {onOpenSchedule ? (
                  <AppButton
                    title={t('appointments.preparation.openSchedule')}
                    onPress={onOpenSchedule}
                    testID="overview-preparation-open-schedule"
                  />
                ) : null}
              </>
            ) : null}
          </>
        ) : (
          <AppText>{t('appointments.preparation.loading')}</AppText>
        )}
      </AppointmentPreparationSnapshotSurface>
    </NavigationRouteScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 16, backgroundColor: appColors.background },
  title: { fontSize: 30, fontWeight: '700' },
});
