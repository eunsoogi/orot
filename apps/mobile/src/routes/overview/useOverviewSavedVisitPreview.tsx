import {
  readOverviewNativeSceneIdentity,
  type OverviewNativeSceneIdentity,
} from '../../navigation/overviewNativeSceneAdmission';
import { sameInitialVisitScene } from './visitNativeSceneStamp';
import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
  type ReactElement,
} from 'react';
import type { Appointment } from '@orot/domain';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServiceTypes';
import type { RestoredSavedVisitQuestions } from '../../aiFeatures/integration/savedVisitQuestionTypes';
import { samePreparedVisit } from '../../aiFeatures/integration/visitRoutePreparation';
import { useAppointmentReminderRuntime } from '../../appointmentReminders/AppointmentReminderContext';
import { subscribeReviewedQuestionCommit } from '../../agent/visitQuestions/reviewedQuestionCommits';
import { subscribeAppointmentChanges } from '../../appointments/appointmentChangeEvents';
import { watchSavedReportNativeProtection } from '../../generatedReports/savedReportNativeProtection';
import { reproveOverviewVisit } from './reproveOverviewVisit';
import { useRetainedRouteDataAccess } from '../../navigation/useRetainedRouteDataAccess';
import { hasAppointmentPreparationSnapshotSurface } from '../../appointmentReminders/AppointmentPreparationSnapshotSurface';
import { renderSavedVisitPreview } from './OverviewSavedVisitSnapshot';
import { useStableVisitAppointment } from './useOverviewVisitAction';
import { t } from '../../i18n';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import { isEligibleNextVisit } from '../nextAppointment';
import { useOverviewVisitUnlock } from './useOverviewVisitUnlock';
export type Published = {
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
  const nativeAnchor = useRef<OverviewNativeSceneIdentity | undefined>(
    undefined,
  );
  const witness =
    useRef<ReturnType<typeof watchSavedReportNativeProtection>>(undefined);
  const retire = useCallback(() => {
    epoch.current?.abort();
    epoch.current = undefined;
    settled.current = false;
    nativeAnchor.current = undefined;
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
      () => {
        const held = epoch.current;
        return reproveOverviewVisit(
          held,
          witness.current,
          () =>
            active &&
            ownership?.isCurrent() !== false &&
            settled.current &&
            epoch.current === held &&
            !!published &&
            published.controller === held &&
            !!displayed.current &&
            samePreparedVisit(displayed.current, published.appointment),
          nativeAnchor.current,
        );
      },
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
      controller.abort();
      settled.current = false;
      nativeAnchor.current = undefined;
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
        const first = await readOverviewNativeSceneIdentity();
        if (!current()) return;
        if (!(await exact())) return unavailable();
        if (!current()) return;
        const saved = await loadSaved(appointment.id);
        if (!current()) return;
        if (saved.appointmentId !== appointment.id || !(await exact()))
          return unavailable();
        if (saved.status !== 'ready') return unavailable(saved.message);
        if ((await native.confirm()) && current()) {
          const last = await readOverviewNativeSceneIdentity();
          if (!current()) return;
          if ((first || last) && !sameInitialVisitScene(first, last))
            return loseProtection();
          nativeAnchor.current = sameInitialVisitScene(first, last)
            ? last
            : undefined;
          settled.current = nativeAnchor.current !== undefined;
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
  // Never mint a canonical startup receipt from a covered snapshot.
  const status = canCertify ? published.status : 'pending';
  if (
    published.status === 'empty' ||
    (published.status === 'unavailable' &&
      (published.controller.signal.aborted || !published.message))
  )
    return { status };
  const content = renderSavedVisitPreview({
    appointment,
    published,
    canCertify,
    canAct,
    onCovered: () => {
      if (epoch.current === published.controller) invalidate();
    },
  });
  return { status, content };
}
