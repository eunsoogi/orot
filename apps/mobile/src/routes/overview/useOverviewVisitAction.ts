import { useRef, useState } from 'react';
import type { Appointment } from '@orot/domain';
import { samePreparedVisit } from '../../aiFeatures/integration/visitRoutePreparation';
import type { OverviewVisitQuestionsOwner } from './overviewVisitQuestionsOwner';
import { startOverviewVisitQuestions } from './startOverviewVisitQuestions';
import { latestOverviewVisitMessage } from './overviewVisitDisplayReceipt';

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
  clearFailure,
  settle,
}: Pick<Owner, 'appointment' | 'prepare' | 'store'> & {
  session: { readonly id: number } | undefined;
  allowed: boolean;
  current: (appointment: Appointment) => boolean;
  signal: AbortSignal | undefined;
  loadAppointment: (appointment: Appointment) => Promise<boolean>;
  invalidate: () => void;
  failed: () => void;
  clearFailure: () => void;
  settle?: (previousReceipt: string | undefined) => Promise<boolean>;
}) {
  const starting = useRef(false);
  const [pending, setPending] = useState(false);
  type TerminalScope = 'generic' | 'recent_local_health' | 'no_supported_topic';
  const [terminalResult, setTerminalResult] = useState<{
    appointment: Appointment;
    scope: TerminalScope;
  }>();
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
    // An explicit start reads the real store; no app-side protection witness.
    starting.current = true;
    setPending(true);
    clearFailure();
    setTerminalResult(undefined);
    try {
      if (!current(appointment)) return;
      if (!(await loadAppointment(appointment))) {
        if (current(appointment)) invalidate();
        return;
      }
      if (!current(appointment)) return;
      const snapshot = store.getSnapshot();
      if (snapshot.activeId !== session.id) return;
      const previous = latestOverviewVisitMessage(
        snapshot.sessions.find(item => item.id === session.id)?.messages,
        appointment,
      )?.retainedTurnId;
      const observed: { scope?: TerminalScope } = {};
      await startOverviewVisitQuestions({
        store,
        appointment,
        sessionId: session.id,
        prepare: async (...args) => {
          const result = await prepare(...args);
          observed.scope =
            result.status === 'no_evidence'
              ? (result.visitEmptyScope ?? 'generic')
              : result.status === 'insufficient' &&
                  result.visitNoSupportedTopic === true
                ? 'no_supported_topic'
                : undefined;
          return result;
        },
        current: () => current(appointment),
      });
      if (
        current(appointment) &&
        store.getSnapshot().sessions.find(item => item.id === session.id)?.error
      )
        failed();
      else if (observed.scope && current(appointment))
        setTerminalResult({ appointment, scope: observed.scope });
      else if (
        current(appointment) &&
        settle &&
        !(await settle(previous)) &&
        current(appointment)
      )
        failed();
    } catch {
      if (current(appointment)) failed();
    } finally {
      starting.current = false;
      setPending(false);
    }
  };
  const scope =
    terminalResult?.appointment === appointment
      ? terminalResult?.scope
      : undefined;
  return {
    pending,
    start,
    noEvidence: scope === 'no_supported_topic' ? undefined : scope,
    noSupportedTopic: scope === 'no_supported_topic',
  };
}
