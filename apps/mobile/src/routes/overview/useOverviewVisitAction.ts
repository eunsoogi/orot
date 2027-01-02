import { useRef, useState } from 'react';
import { withScopedConversationPresentation } from '../../ragConversation/scopedConversationRetention';
import type { Appointment } from '@orot/domain';
import { samePreparedVisit } from '../../aiFeatures/integration/visitRoutePreparation';
import type { OverviewVisitQuestionsOwner } from './overviewVisitQuestionsOwner';
import { getRagConversationFailureCopy } from '../../ragConversation/copy';
import {
  captureOverviewVisitFailure,
  visitOutcomeCopy,
} from './overviewVisitFailure';
import { startOverviewVisitQuestions } from './startOverviewVisitQuestions';
import { useRetainedVisitFailure } from './useRetainedVisitFailure';
import type { OverviewVisitSettlementOwner } from './overviewVisitSettlement';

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

/** Starts the preparation. Leaving the screen or the app does not end it. */
export function useOverviewVisitAction({
  appointment,
  prepare,
  session,
  store,
  allowed,
  current,
  owned,
  loadAppointment,
  invalidate,
  failed,
  clearFailure,
  captureSettlement,
}: Pick<Owner, 'appointment' | 'prepare' | 'store'> & {
  session: { readonly id: number } | undefined;
  allowed: boolean;
  /** A press needs the screen in front. */
  current: (appointment: Appointment) => boolean;
  /** What was started needs only its appointment, on any screen. */
  owned: (appointment: Appointment) => boolean;
  loadAppointment: (appointment: Appointment) => Promise<boolean>;
  invalidate: () => void;
  failed: (forAppointment?: Appointment) => void;
  clearFailure: () => void;
  captureSettlement: (
    appointment: Appointment,
    sessionId: number,
  ) => OverviewVisitSettlementOwner;
}) {
  const starting = useRef(false);
  const [pending, setPending] = useState(false);
  type TerminalScope = 'generic' | 'recent_local_health' | 'no_supported_topic';
  const [terminalResult, setTerminalResult] = useState<{
    appointment: Appointment;
    scope: TerminalScope;
  }>();
  const { failure, setFailure } = useRetainedVisitFailure(
    store,
    appointment,
    session?.id,
  );
  const clear = () => {
    clearFailure();
    setFailure(undefined);
  };
  const fail = (
    cause?: string,
    owner = session && captureOverviewVisitFailure(store, session.id),
    forAppointment = appointment ?? undefined,
  ) => {
    setFailure(owner ? owner.tell(cause) : cause, forAppointment);
    failed(forAppointment);
  };
  const start = async () => {
    if (
      !allowed ||
      !appointment ||
      !prepare ||
      !session ||
      starting.current ||
      !current(appointment)
    )
      return;
    // An explicit start reads the real store; no app-side protection witness.
    starting.current = true;
    setPending(true);
    clearFailure();
    setTerminalResult(undefined);
    setFailure(undefined);
    let settlement: OverviewVisitSettlementOwner | undefined;
    let cause: string | undefined = getRagConversationFailureCopy(
      'visit_no_appointment',
    );
    let answered = false;
    const outcome = captureOverviewVisitFailure(store, session.id);
    const acceptedCurrent = () => settlement?.current() ?? owned(appointment);
    try {
      if (!(await loadAppointment(appointment))) {
        if (owned(appointment)) invalidate();
        return;
      }
      cause = undefined;
      if (!owned(appointment)) return;
      const snapshot = store.getSnapshot();
      if (snapshot.activeId !== session.id) return;
      const observed: {
        scope?: TerminalScope;
      } = {};
      await startOverviewVisitQuestions({
        store,
        appointment,
        sessionId: session.id,
        prepare: async (...args) => {
          settlement ??= captureSettlement(appointment, session.id);
          const result = await withScopedConversationPresentation(
            args[2],
            settlement.holdScopedRetention,
            () => prepare(...args),
          );
          cause = visitOutcomeCopy(result);
          answered = result.status === 'answer';
          observed.scope =
            result.status === 'no_evidence'
              ? (result.visitEmptyScope ?? 'generic')
              : result.status === 'insufficient' &&
                  result.visitNoSupportedTopic === true
                ? 'no_supported_topic'
                : undefined;
          return result.status === 'answer' && result.visitQuestions
            ? {
                ...result,
                visitQuestions: {
                  ...result.visitQuestions,
                  overviewAdmission: settlement.admission,
                },
              }
            : result;
        },
        current: () => owned(appointment),
      });
      outcome.ended();
      if (
        store.getSnapshot().sessions.find(item => item.id === session.id)?.error
      ) {
        if (acceptedCurrent()) fail(cause, outcome, appointment);
      } else if (observed.scope) {
        if (acceptedCurrent())
          setTerminalResult({ appointment, scope: observed.scope });
      } else {
        const verified = await settlement?.settle();
        if (!verified && acceptedCurrent()) {
          // The recheck of an answer names no cause; only the card tells it.
          if (answered) failed(appointment);
          else fail(cause, outcome, appointment);
        }
      }
    } catch {
      if (!acceptedCurrent()) return;
      if (answered) failed(appointment);
      else fail(cause, outcome, appointment);
    } finally {
      settlement?.close();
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
    fail,
    clear,
    failure,
    noEvidence: scope === 'no_supported_topic' ? undefined : scope,
    noSupportedTopic: scope === 'no_supported_topic',
  };
}
