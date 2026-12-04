import { observeColdOverview } from '../../appEntry/coldOverviewTrace';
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
import { subscribeReviewedQuestionCommit } from '../../agent/visitQuestions/reviewedQuestionCommits';
import { useAppointmentReminderRuntime } from '../../appointmentReminders/AppointmentReminderContext';
import { subscribeAppointmentChanges } from '../../appointments/appointmentChangeEvents';
import { isEligibleNextVisit } from '../nextAppointment';
import { savedQuestionsUseDeletion } from './savedVisitPreviewDeletion';
import { useRetainedRouteDataAccess } from '../../navigation/useRetainedRouteDataAccess';
import { renderSavedVisitPreview } from './OverviewSavedVisitSnapshot';
import { useStableVisitAppointment } from './useOverviewVisitAction';
import { t } from '../../i18n';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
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

/** Read the saved Visit Questions for the selected appointment once and keep
 * showing them. The appointment comes from the Overview owner's settled list,
 * so displaying it is not followed by another appointment or source
 * re-check. App lifecycle (background, app switcher, lock) and tab or child
 * returns perform no read. A committed reviewed-question edit or appointment
 * mutation re-reads in place: the current card stays until the new result is
 * ready, then the result replaces it. A change that arrives while the card
 * cannot read is kept as unsettled and read once when it can. A source
 * deletion matters only when it can touch the shown questions' citations.
 * A re-read after an appointment mutation confirms the visit is unchanged. A
 * local data clear or route retirement drops the content. */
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
  const appointmentChanged = useRef(false);
  const overlapped = useRef(false);
  const retire = useCallback(() => {
    epoch.current?.abort();
    epoch.current = undefined;
    settled.current = false;
  }, []);
  const invalidate = useCallback(() => {
    retire();
    setPublished(undefined);
    refresh();
  }, [retire]);
  const shown = useRef(published);
  shown.current = published;
  const accessible = useRef<() => boolean>(() => false);
  // A real change re-reads now when the card can read, otherwise it is marked
  // unsettled so that the next time the card can read it reads once.
  const changed = useCallback(() => {
    if (!accessible.current()) retire();
    refresh();
  }, [retire]);
  const sourceDeleted = useCallback(
    (_origin: unknown, deletedIds?: ReadonlySet<string>) => {
      const current = shown.current;
      // A deletion that cannot touch the shown questions is not a change. A
      // read in flight judges it itself (commit fence); if it fails, retry.
      if (deletedIds && !settled.current) overlapped.current = true;
      if (
        deletedIds &&
        (!settled.current ||
          current?.status !== 'populated' ||
          !savedQuestionsUseDeletion(current.saved, deletedIds))
      )
        return;
      invalidate();
    },
    [invalidate],
  );
  const { ownsData, accessVersion, canAccess } = useRetainedRouteDataAccess(
    active,
    ownership,
    invalidate,
    retire,
    () => settled.current,
    actionsCurrent,
    false,
    sourceDeleted,
  );
  accessible.current = canAccess;
  useEffect(
    () =>
      subscribeAppointmentChanges(() => {
        appointmentChanged.current = true;
        changed();
      }),
    [changed],
  );
  const appointmentId = appointment?.id;
  useEffect(
    () =>
      appointmentId
        ? subscribeReviewedQuestionCommit(appointmentId, changed)
        : undefined,
    [appointmentId, changed],
  );
  useEffect(() => {
    if (!canAccess() || !appointment || !loadSaved) return;
    const controller = new AbortController();
    epoch.current?.abort();
    epoch.current = controller;
    const current = () =>
      epoch.current === controller &&
      !controller.signal.aborted &&
      !!displayed.current &&
      samePreparedVisit(displayed.current, appointment);
    const publish = (next: Published) => {
      settled.current = true;
      setPublished(next);
    };
    overlapped.current = false;
    const verify = appointmentChanged.current;
    appointmentChanged.current = false;
    const exact = async () =>
      !verify ||
      (!!runtime &&
        (await runtime.list()).some(
          row =>
            row.id === appointment.id &&
            isEligibleNextVisit(row, Date.now()) &&
            samePreparedVisit(row, appointment),
        ));
    const read = async () => {
      try {
        if (!(await exact())) {
          if (current())
            publish({
              appointment,
              controller,
              status: 'unavailable',
              message: t('appointments.preparation.changed'),
            });
          return;
        }
        if (!current()) return;
        const saved = await observeColdOverview('visitQuestions', 'read', () =>
          loadSaved(appointment.id),
        );
        if (!current()) return;
        if (saved.appointmentId !== appointment.id)
          return publish({
            appointment,
            controller,
            status: 'unavailable',
            message: t('appointments.preparation.changed'),
          });
        // A change committed during the read is applied by reading again.
        if (
          saved.status !== 'ready' &&
          (overlapped.current ||
            saved.failureReason === 'changed_saved_questions')
        )
          return refresh();
        if (saved.status !== 'ready')
          return publish({
            appointment,
            controller,
            status: 'unavailable',
            message: saved.message,
          });
        publish(
          saved.questions.length
            ? { appointment, controller, status: 'populated', saved }
            : { appointment, controller, status: 'empty' },
        );
      } catch {
        if (current())
          publish({
            appointment,
            controller,
            status: 'unavailable',
            message: t('overview.artifact.error'),
          });
      }
    };
    read();
    return () => {
      if (controller.signal.aborted) return;
      controller.abort();
      // An interrupted verification must run again with the next read.
      if (verify) appointmentChanged.current = true;
    };
    // `accessVersion` restarts a first read that a route change interrupted.
  }, [
    accessVersion,
    appointment,
    canAccess,
    displayed,
    loadSaved,
    revision,
    runtime,
  ]);
  if (!appointment || !ownsData()) return { status: 'pending' };
  if (!loadSaved) return { status: 'unavailable' };
  if (!published || !samePreparedVisit(appointment, published.appointment))
    return { status: 'pending' };
  if (
    published.status === 'empty' ||
    (published.status === 'unavailable' && !published.message)
  )
    return { status: published.status };
  const content = renderSavedVisitPreview({
    appointment,
    published,
  });
  return { status: published.status, content };
}
