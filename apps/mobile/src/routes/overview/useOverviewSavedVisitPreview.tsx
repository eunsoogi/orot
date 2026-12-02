import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
  type ReactElement,
} from 'react';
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
import { AppText } from '../../layout/AppText';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import { isEligibleNextVisit } from '../nextAppointment';
import { VisitDayQuestionsContent } from '../VisitDayQuestionsContent';
import { useOverviewVisitUnlock } from './useOverviewVisitUnlock';

type Published = {
  readonly appointment: Appointment;
  readonly controller: AbortController;
} & (
  | { readonly status: 'empty' }
  | { readonly status: 'unavailable'; readonly message?: string }
  | {
      readonly status: 'populated';
      readonly saved: RestoredSavedVisitQuestions;
    }
);

type PreviewInput = {
  readonly appointment: Appointment | null;
  readonly active: boolean;
  readonly ownership?: NavigationRouteOwnership;
  readonly loadSaved?: AiFeatureServices['loadSavedVisitQuestions'];
};

export type SavedVisitPreviewState = Readonly<{
  status: 'pending' | Published['status'];
  content?: ReactElement;
}>;

/** Expose the existing visible preview without changing older callers. */
export function useOverviewSavedVisitPreview(input: PreviewInput) {
  return useOverviewSavedVisitPreviewState(input).content;
}

/** A single, exact display-owned restore. A missing selected appointment is
 * pending here; the parent appointment list alone can prove there is none. */
export function useOverviewSavedVisitPreviewState({
  appointment,
  active,
  ownership,
  loadSaved,
}: PreviewInput): SavedVisitPreviewState {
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
      // Keep only a content-free declined status for this selected owner.
      // Its closed native witness and aborted read can never publish text.
      controller.abort();
      setPublished({ appointment, controller, status: 'unavailable' });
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
        setPublished({
          appointment,
          controller,
          status: 'unavailable',
          message,
        });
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
          setPublished(
            saved.questions.length
              ? { appointment, controller, status: 'populated', saved }
              : { appointment, controller, status: 'empty' },
          );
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

  if (!appointment || !canAccess()) return { status: 'pending' };
  if (!runtime || !loadSaved) return { status: 'unavailable' };
  if (
    !published ||
    epoch.current !== published.controller ||
    !samePreparedVisit(appointment, published.appointment)
  )
    return { status: 'pending' };
  if (published.status === 'empty') return { status: 'empty' };
  if (
    published.status === 'unavailable' &&
    (published.controller.signal.aborted || !published.message)
  )
    return { status: 'unavailable' };
  return {
    status: published.status,
    content: (
      <View style={styles.content} testID="overview-saved-visit-questions">
        {published.status === 'populated' ? (
          <VisitDayQuestionsContent
            appointment={appointment}
            saved={published.saved}
            presentation="overview"
          />
        ) : (
          <AppText accessibilityRole="alert">{published.message}</AppText>
        )}
      </View>
    ),
  };
}
const styles = StyleSheet.create({ content: { gap: 12 } });
