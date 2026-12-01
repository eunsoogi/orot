import { useRef, useState } from 'react';
import type { Appointment } from '@orot/domain';
import { samePreparedVisit } from '../../aiFeatures/integration/visitRoutePreparation';
import { watchSavedReportNativeProtection } from '../../generatedReports/savedReportNativeProtection';
import type { OverviewVisitQuestionsOwner } from './overviewVisitQuestionsOwner';
import { startOverviewVisitQuestions } from './startOverviewVisitQuestions';

type Owner = OverviewVisitQuestionsOwner;

/** Parent refreshes can republish an equal appointment without changing the lease. */
export function useStableVisitAppointment<
  T extends Appointment | null | undefined,
>(appointment: T) {
  const owner = useRef(appointment);
  if (
    !owner.current ||
    !appointment ||
    !samePreparedVisit(owner.current, appointment)
  )
    owner.current = appointment;
  return owner;
}

/** A retained display never extends the lifetime of an action started before blur. */
export function useOverviewVisitAction({
  appointment,
  prepare,
  session,
  store,
  allowed,
  current,
  signal,
  loadAppointment,
  invalidate,
  failed,
}: Pick<Owner, 'appointment' | 'prepare' | 'store'> & {
  session: { readonly id: number } | undefined;
  allowed: boolean;
  current: (appointment: Appointment) => boolean;
  signal: AbortSignal | undefined;
  loadAppointment: (appointment: Appointment) => Promise<boolean>;
  invalidate: () => void;
  failed: () => void;
}) {
  const starting = useRef(false);
  const [pending, setPending] = useState(false);
  const start = async () => {
    if (
      !allowed ||
      !appointment ||
      !prepare ||
      !session ||
      !signal ||
      starting.current ||
      !current(appointment)
    )
      return;
    const native = watchSavedReportNativeProtection(signal, () => {
      if (current(appointment)) invalidate();
    });
    if (!native) return;
    starting.current = true;
    setPending(true);
    try {
      if (!(await native.confirm()) || !current(appointment)) return;
      if (!(await loadAppointment(appointment))) {
        if (current(appointment)) invalidate();
        return;
      }
      if (!current(appointment)) return;
      await startOverviewVisitQuestions({
        store,
        appointment,
        sessionId: session.id,
        prepare,
        current: () => current(appointment),
      });
      if (
        current(appointment) &&
        store.getSnapshot().sessions.find(item => item.id === session.id)?.error
      )
        failed();
    } catch {
      if (current(appointment)) failed();
    } finally {
      native.dispose();
      starting.current = false;
      setPending(false);
    }
  };
  return { pending, start };
}
