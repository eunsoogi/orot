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
import { subscribeReviewedQuestionCommit } from '../../agent/visitQuestions/reviewedQuestionCommits';
import { subscribeAppointmentChanges } from '../../appointments/appointmentChangeEvents';
import { watchSavedReportNativeProtection } from '../../generatedReports/savedReportNativeProtection';
import { reproveWatchedReport } from '../../navigation/confirmRetainedNativeForeground';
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
  readonly actionsCurrent?: () => boolean;
  readonly ownership?: NavigationRouteOwnership;
  readonly loadSaved?: AiFeatureServices['loadSavedVisitQuestions'];
};
export type SavedVisitPreviewState = Readonly<{
  status: 'pending' | Published['status'];
  content?: ReactElement;
}>;

export function useOverviewSavedVisitPreview(input: PreviewInput) {
  return useOverviewSavedVisitPreviewState(input).content;
}

/** Scope startup receipts and retained paint to the same protected appointment read. */
export function useOverviewSavedVisitPreviewState({
  appointment,
  active,
  actionsCurrent,
  ownership,
  loadSaved,
}: PreviewInput): SavedVisitPreviewState {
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
      () => reproveWatchedReport(epoch.current, witness.current),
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
      // Never keep protected content or mint a fresh positive startup receipt on denial.
      controller.abort();
      settled.current = false;
      witness.current = undefined;
      setPublished({ appointment, controller, status: 'unavailable' });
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
        if ((await native.confirm()) && current()) {
          settled.current = true;
          setPublished(
            saved.questions.length
              ? { appointment, controller, status: 'populated', saved }
              : { appointment, controller, status: 'empty' },
          );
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
  const canCertify = canAccess();
  const covered =
    active && hasAppointmentPreparationSnapshotSurface && canPresent();
  if (!appointment || (!canCertify && !covered)) return { status: 'pending' };
  if (!runtime || !loadSaved) return { status: 'unavailable' };
  if (
    !published ||
    epoch.current !== published.controller ||
    !samePreparedVisit(appointment, published.appointment)
  )
    return { status: 'pending' };
  // A shield may retain pixels during foreground reproof; it cannot issue
  // a new positive startup receipt without the canonical admission.
  const status = canCertify ? published.status : 'pending';
  if (
    published.status === 'empty' ||
    (published.status === 'unavailable' &&
      (published.controller.signal.aborted || !published.message))
  )
    return { status };
  const preview = (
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
  );
  // A native cover can keep settled pixels mounted while authorization is rechecked.
  // The retained snapshot never carries tap or accessibility permission.
  const content = hasAppointmentPreparationSnapshotSurface ? (
    <AppointmentPreparationSnapshotSurface
      pointerEvents={canAct() ? 'auto' : 'none'}
      retireOnWindowRebind
      parkOnSameWindowDetach
      onLocalized={invalidate}
      onDetached={invalidate}
    >
      <View
        accessibilityElementsHidden={!canAct()}
        importantForAccessibility={canAct() ? 'auto' : 'no-hide-descendants'}
      >
        {canCertify ? preview : null}
      </View>
    </AppointmentPreparationSnapshotSurface>
  ) : (
    preview
  );
  return { status, content };
}
const styles = StyleSheet.create({ content: { gap: 12 } });
