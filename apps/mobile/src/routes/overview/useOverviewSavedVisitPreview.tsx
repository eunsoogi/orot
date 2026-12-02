import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { Appointment } from '@orot/domain';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServiceTypes';
import type { RestoredSavedVisitQuestions } from '../../aiFeatures/integration/savedVisitQuestionTypes';
import { samePreparedVisit } from '../../aiFeatures/integration/visitRoutePreparation';
import { useAppointmentReminderRuntime } from '../../appointmentReminders/AppointmentReminderContext';
import { subscribeReviewedQuestionCommit } from '../../agent/visitQuestions/reviewedQuestionCommits';
import { subscribeAppointmentChanges } from '../../appointments/appointmentChangeEvents';
import { watchSavedReportNativeProtection } from '../../generatedReports/savedReportNativeProtection';
import { useRetainedRouteDataAccess } from '../../navigation/useRetainedRouteDataAccess';
import {
  AppointmentPreparationSnapshotSurface,
  hasAppointmentPreparationSnapshotSurface,
} from '../../appointmentReminders/AppointmentPreparationSnapshotSurface';
import { useStableVisitAppointment } from './useOverviewVisitAction';
import { t } from '../../i18n';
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
  actionsCurrent,
  ownership,
  loadSaved,
}: {
  readonly appointment: Appointment | null;
  readonly active: boolean;
  readonly actionsCurrent?: () => boolean;
  readonly ownership?: NavigationRouteOwnership;
  readonly loadSaved?: AiFeatureServices['loadSavedVisitQuestions'];
}) {
  const runtime = useAppointmentReminderRuntime();
  const displayed = useStableVisitAppointment(appointment);
  appointment = displayed.current;
  const [revision, refresh] = useReducer((value: number) => value + 1, 0);
  const [published, setPublished] = useState<Published>();
  const epoch = useRef<AbortController | undefined>(undefined);
  const settled = useRef(false);
  const witness =
    useRef<ReturnType<typeof watchSavedReportNativeProtection>>(undefined);
  const retire = useCallback(() => {
    epoch.current?.abort();
    epoch.current = undefined;
    settled.current = false;
    witness.current = undefined;
  }, []);
  const invalidate = useCallback(() => {
    retire();
    setPublished(undefined);
    refresh();
  }, [retire]);
  const { canAccess, canAct, canPresent, accessVersion } =
    useRetainedRouteDataAccess(
      active,
      ownership,
      invalidate,
      retire,
      () => settled.current,
      async () => (await witness.current?.confirm()) === true,
      actionsCurrent,
    );
  useOverviewVisitUnlock(active, canAccess, invalidate, settled);
  useEffect(() => {
    const unsubscribe = subscribeAppointmentChanges(invalidate);
    return () => {
      unsubscribe();
    };
  }, [invalidate]);
  const appointmentId = appointment?.id;
  useEffect(
    () =>
      appointmentId
        ? subscribeReviewedQuestionCommit(appointmentId, invalidate)
        : undefined,
    [appointmentId, invalidate],
  );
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
      if (epoch.current !== controller || controller.signal.aborted) return;
      retire();
      setPublished(undefined);
    };
    const native = watchSavedReportNativeProtection(
      controller.signal,
      loseProtection,
      undefined,
      () => settled.current,
    );
    witness.current = native;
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
        if ((await native.confirm()) && current()) {
          settled.current = true;
          setPublished({ appointment, controller, saved });
        }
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
    displayed,
    loadSaved,
    retire,
    revision,
    runtime,
  ]);

  if (
    !appointment ||
    !published ||
    epoch.current !== published.controller ||
    !(
      canAccess() ||
      (hasAppointmentPreparationSnapshotSurface && canPresent())
    ) ||
    !samePreparedVisit(appointment, published.appointment)
  )
    return undefined;
  // Overview suppresses restoration metadata, so a notice alone has no visible body.
  if (published.saved && !published.saved.questions.length) return undefined;
  const preview = (
    <View style={styles.content} testID="overview-saved-visit-questions">
      {published.saved ? (
        <VisitDayQuestionsContent
          appointment={appointment}
          saved={published.saved}
          presentation="overview"
        />
      ) : (
        <AppText accessibilityRole="alert">{published.message}</AppText>
      )}
    </View>
  );
  // A native cover can keep settled pixels mounted while authorization is rechecked.
  // The retained snapshot never carries tap or accessibility permission.
  return hasAppointmentPreparationSnapshotSurface ? (
    <AppointmentPreparationSnapshotSurface
      pointerEvents={canAct() ? 'auto' : 'none'}
      retireOnWindowRebind
      onLocalized={invalidate}
      onDetached={invalidate}
    >
      <View
        accessibilityElementsHidden={!canAct()}
        importantForAccessibility={canAct() ? 'auto' : 'no-hide-descendants'}
      >
        {preview}
      </View>
    </AppointmentPreparationSnapshotSurface>
  ) : (
    preview
  );
}
const styles = StyleSheet.create({ content: { gap: 12 } });
