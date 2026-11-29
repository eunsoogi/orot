import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { Appointment } from '@orot/domain';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServiceTypes';
import type { RestoredSavedVisitQuestions } from '../../aiFeatures/integration/savedVisitQuestionTypes';
import { samePreparedVisit } from '../../aiFeatures/integration/visitRoutePreparation';
import { useAppointmentReminderRuntime } from '../../appointmentReminders/AppointmentReminderContext';
import { subscribeAppointmentChanges } from '../../appointments/appointmentChangeEvents';
import { watchSavedReportNativeProtection } from '../../generatedReports/savedReportNativeProtection';
import { useGeneratedReportAccess } from '../../generatedReports/useGeneratedReportAccess';
import { t } from '../../i18n';
import { AppButton } from '../../layout/AppButton';
import { AppText } from '../../layout/AppText';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import { isEligibleNextVisit } from '../nextAppointment';
import { VisitDayQuestionsContent } from '../VisitDayQuestionsContent';
import { useOverviewVisitUnlock } from './useOverviewVisitUnlock';

type Published = {
  readonly appointment: Appointment;
  readonly controller: AbortController;
  readonly message?: string;
  readonly saved?: RestoredSavedVisitQuestions;
};

/** Read existing saved questions for an exact display-owned manual, ongoing or confirmed visit.
 * This path never asks a provider, and doesn't lend saved-read authority to Create. */
export function useOverviewSavedVisitPreview({
  appointment,
  active,
  ownership,
  loadSaved,
}: {
  readonly appointment: Appointment | null;
  readonly active: boolean;
  readonly ownership?: NavigationRouteOwnership;
  readonly loadSaved?: AiFeatureServices['loadSavedVisitQuestions'];
}) {
  const runtime = useAppointmentReminderRuntime();
  const displayed = useRef(appointment);
  displayed.current = appointment;
  const [revision, refresh] = useReducer((value: number) => value + 1, 0);
  const [published, setPublished] = useState<Published>();
  const epoch = useRef<AbortController | undefined>(undefined);
  const retire = useCallback(() => {
    epoch.current?.abort();
    epoch.current = undefined;
  }, []);
  const invalidate = useCallback(() => {
    retire();
    setPublished(undefined);
    refresh();
  }, [retire]);
  const { canAccess, accessVersion } = useGeneratedReportAccess(
    active,
    ownership,
    invalidate,
    retire,
  );
  useOverviewVisitUnlock(active, canAccess, invalidate);
  useEffect(() => {
    if (!active) return;
    const unsubscribe = subscribeAppointmentChanges(invalidate);
    return () => {
      unsubscribe();
    };
  }, [active, invalidate]);
  useEffect(() => {
    if (!canAccess() || !appointment || !runtime || !loadSaved) return;
    const controller = new AbortController();
    epoch.current = controller;
    const current = () =>
      epoch.current === controller &&
      !controller.signal.aborted &&
      canAccess() &&
      displayed.current &&
      samePreparedVisit(displayed.current, appointment);
    const loseProtection = () => {
      if (!current()) return;
      retire();
      setPublished(undefined);
    };
    const native = watchSavedReportNativeProtection(
      controller.signal,
      loseProtection,
    );
    const exact = async () => {
      const selected = (await runtime.list()).find(
        row => row.id === appointment.id,
      );
      return (
        selected &&
        isEligibleNextVisit(selected, Date.now()) &&
        samePreparedVisit(selected, appointment)
      );
    };
    const unavailable = async (
      message = t('appointments.preparation.changed'),
    ) => {
      if (native && current() && (await native.confirm()) && current())
        setPublished({ appointment, controller, message });
    };
    const read = async () => {
      try {
        if (!native || !(await native.confirm()) || !current()) return;
        if (!(await exact())) return unavailable();
        if (!current()) return;
        const saved = await loadSaved(appointment.id);
        if (!current()) return;
        if (saved.appointmentId !== appointment.id || !(await exact()))
          return unavailable();
        if (saved.status !== 'ready') return unavailable(saved.message);
        if ((await native.confirm()) && current())
          setPublished({ appointment, controller, saved });
      } catch {
        await unavailable(t('overview.artifact.error'));
      }
    };
    read();
    return () => {
      if (epoch.current === controller) retire();
      else controller.abort();
    };
  }, [
    accessVersion,
    appointment,
    canAccess,
    loadSaved,
    retire,
    revision,
    runtime,
  ]);

  if (
    !appointment ||
    !published ||
    epoch.current !== published.controller ||
    !canAccess() ||
    !samePreparedVisit(appointment, published.appointment)
  )
    return undefined;
  if (
    published.saved &&
    !published.saved.questions.length &&
    !published.saved.restorationNotice
  )
    return undefined;
  return (
    <View style={styles.content} testID="overview-saved-visit-questions">
      {published.saved ? (
        <VisitDayQuestionsContent
          appointment={appointment}
          saved={published.saved}
        />
      ) : (
        <>
          <AppText accessibilityRole="alert">{published.message}</AppText>
          <AppButton
            title={t('appointments.preparation.retry')}
            onPress={invalidate}
            testID="overview-saved-visit-questions-retry"
          />
        </>
      )}
    </View>
  );
}
const styles = StyleSheet.create({ content: { gap: 12 } });
