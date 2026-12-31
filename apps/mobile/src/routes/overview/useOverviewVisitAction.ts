import { useRef, useState } from 'react';
import { withScopedConversationPresentation } from '../../ragConversation/scopedConversationRetention';
import type { RagConversationOutcome } from '../../ragConversation/outcome';
import type { Appointment } from '@orot/domain';
import { samePreparedVisit } from '../../aiFeatures/integration/visitRoutePreparation';
import type { OverviewVisitQuestionsOwner } from './overviewVisitQuestionsOwner';
import { startOverviewVisitQuestions } from './startOverviewVisitQuestions';
import type { OverviewVisitSettlementOwner } from './overviewVisitSettlement';

type Owner = OverviewVisitQuestionsOwner;
export type OverviewVisitFailure = 'answer_unverified' | 'records_unread';

/** A refused answer reads the same whether an adapter or the shared runtime
 * refused it. Other failures keep the card's general message. */
function visitFailure(
  result: RagConversationOutcome,
): OverviewVisitFailure | undefined {
  if (result.status !== 'failure') return undefined;
  if (result.kind === 'retrieval_failed') return 'records_unread';
  return result.kind === 'validation_failed' ||
    result.kind === 'provider_response_malformed'
    ? 'answer_unverified'
    : undefined;
}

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
  captureSettlement,
}: Pick<Owner, 'appointment' | 'prepare' | 'store'> & {
  session: { readonly id: number } | undefined;
  allowed: boolean;
  current: (appointment: Appointment) => boolean;
  signal: AbortSignal | undefined;
  loadAppointment: (appointment: Appointment) => Promise<boolean>;
  invalidate: () => void;
  failed: () => void;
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
  const [failure, setFailure] = useState<OverviewVisitFailure>();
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
    setFailure(undefined);
    let settlement: OverviewVisitSettlementOwner | undefined;
    const acceptedCurrent = () => settlement?.current() ?? current(appointment);
    try {
      if (!current(appointment)) return;
      if (!(await loadAppointment(appointment))) {
        if (current(appointment)) invalidate();
        return;
      }
      if (!current(appointment)) return;
      const snapshot = store.getSnapshot();
      if (snapshot.activeId !== session.id) return;
      const observed: {
        scope?: TerminalScope;
        failure?: OverviewVisitFailure;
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
          observed.failure = visitFailure(result);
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
        current: () => current(appointment),
      });
      if (
        store.getSnapshot().sessions.find(item => item.id === session.id)?.error
      ) {
        if (acceptedCurrent()) {
          setFailure(observed.failure);
          failed();
        }
      } else if (observed.scope) {
        if (acceptedCurrent())
          setTerminalResult({ appointment, scope: observed.scope });
      } else {
        const verified = await settlement?.settle();
        if (!verified && acceptedCurrent()) failed();
      }
    } catch {
      if (acceptedCurrent()) failed();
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
    failure,
    noEvidence: scope === 'no_supported_topic' ? undefined : scope,
    noSupportedTopic: scope === 'no_supported_topic',
  };
}
