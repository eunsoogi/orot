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
import { retryableSavedVisitRead } from '../../aiFeatures/integration/savedVisitQuestionFailure';
import { subscribeReviewedQuestionCommit } from '../../agent/visitQuestions/reviewedQuestionCommits';
import { useAppointmentReminderRuntime } from '../../appointmentReminders/AppointmentReminderContext';
import { subscribeAppointmentChanges } from '../../appointments/appointmentChangeEvents';
import { isEligibleNextVisit } from '../nextAppointment';
import { useSavedVisitRowChanges } from './useSavedVisitRowChanges';
import {
  noHeldChanges,
  readAgainAfter,
  type HeldChanges,
} from './savedVisitPreviewDeletion';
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
  | {
      readonly status: 'unavailable';
      readonly message?: string;
      readonly retryable?: boolean; // a transient read failure
    }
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

/** Read the saved Visit Questions for the selected appointment (from the
 * Overview owner's settled list) once and keep showing them: lifecycle and
 * tab or child returns perform no read. A committed reviewed-question edit or
 * appointment mutation re-reads in place, the card staying until the new
 * result replaces it; one that arrives while the card cannot read is read
 * once when it can. A source deletion matters only when it removed a shown
 * question row. A re-read after an appointment mutation confirms the visit
 * is unchanged; a local data clear or route retirement drops it. A failed
 * read stays failed through ordinary returns (no automatic re-read); a
 * transient one offers an explicit retry that reads once more. */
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
  const overlapped = useRef<HeldChanges>(noHeldChanges());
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
      // A named deletion matters only through the question rows it removed.
      if (deletedIds && !settled.current) overlapped.current.events++;
      if (!deletedIds) invalidate();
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
  useSavedVisitRowChanges(settled, shown, overlapped, changed, invalidate);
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
      shown.current = next; // judged by deletions before it renders
      setPublished(next);
    };
    overlapped.current = noHeldChanges();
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
        // A change committed from the read until now is applied by re-reading.
        if (readAgainAfter(saved, overlapped.current)) return refresh();
        if (saved.status !== 'ready')
          return publish({
            appointment,
            controller,
            status: 'unavailable',
            message: saved.message,
            retryable: retryableSavedVisitRead(saved.failureReason),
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
            retryable: true,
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
    onRetry: invalidate, // one read; the card is pending until it publishes
  });
  return { status: published.status, content };
}
