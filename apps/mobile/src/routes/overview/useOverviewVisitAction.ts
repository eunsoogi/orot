import { useRef, useState } from 'react';
import { checkedUpcomingCalendarAppointment } from '../../agent/visitQuestions/appointmentFreshness';
import { t } from '../../i18n';
import { overviewVisitFailureFingerprint } from '../../ragConversation/conversationVisitQuestions';
import { latestOverviewDisplayMessage } from '../../ragConversation/overviewLiveConversationTurn';
import { withScopedConversationPresentation } from '../../ragConversation/scopedConversationRetention';
import type { RagConversationOutcome } from '../../ragConversation/outcome';
import type { Appointment } from '@orot/domain';
import { samePreparedVisit } from '../../aiFeatures/integration/visitRoutePreparation';
import { resolveOverviewVisitFailureText } from './overviewVisitFailureCopy';
import type { OverviewVisitQuestionsOwner } from './overviewVisitQuestionsOwner';
import { startOverviewVisitQuestions } from './startOverviewVisitQuestions';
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
  loadAppointmentById,
  invalidate,
  clearFailure,
  captureSettlement,
}: Pick<Owner, 'appointment' | 'prepare' | 'store'> & {
  session: { readonly id: number } | undefined;
  allowed: boolean;
  current: (appointment: Appointment) => boolean;
  signal: AbortSignal | undefined;
  loadAppointment: (appointment: Appointment) => Promise<boolean>;
  loadAppointmentById?: (id: string) => Promise<Appointment | null>;
  invalidate: () => void;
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
    appointmentId: string;
    scope: TerminalScope;
  }>();
  const publishFailure = (
    sessionId: number,
    target: Appointment,
    text: string,
  ) => {
    const live = store
      .getSnapshot()
      .sessions.find(item => item.id === sessionId);
    store.setOverviewVisitFailure(sessionId, {
      appointmentId: target.id,
      appointmentFingerprint: overviewVisitFailureFingerprint(target),
      latestMessageId: live
        ? (latestOverviewDisplayMessage(live)?.id ?? null)
        : null,
      text,
    });
  };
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
    starting.current = true;
    setPending(true);
    clearFailure();
    setTerminalResult(undefined);
    store.setOverviewVisitFailure(session.id, undefined);
    let settlement: OverviewVisitSettlementOwner | undefined;
    const acceptedCurrent = () => settlement?.current() ?? current(appointment);
    try {
      if (!current(appointment)) return;
      if (!(await loadAppointment(appointment))) {
        if (current(appointment)) invalidate();
        return;
      }
      if (!current(appointment)) return;
      if (store.getSnapshot().activeId !== session.id) return;
      const observed: {
        scope?: TerminalScope;
        outcome?: RagConversationOutcome;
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
          observed.outcome = result;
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
      const liveSession = store
        .getSnapshot()
        .sessions.find(item => item.id === session.id);
      const hasDraftForPress = Boolean(
        settlement &&
        liveSession?.messages.some(
          item =>
            item.visitQuestions?.overviewAdmission === settlement!.admission,
        ),
      );
      if (hasDraftForPress && settlement) {
        const settled = await settlement.settle(loadAppointmentById);
        if (settled === 'verified') {
          store.setOverviewVisitFailure(session.id, undefined);
        } else if (settled === 'rejected' && acceptedCurrent()) {
          publishFailure(
            session.id,
            appointment,
            t('overview.widget.visit.answerUnverified'),
          );
        }
      } else if (observed.scope) {
        if (acceptedCurrent())
          setTerminalResult({
            appointmentId: appointment.id,
            scope: observed.scope,
          });
      } else if (acceptedCurrent()) {
        if (loadAppointmentById) {
          const fresh = await loadAppointmentById(appointment.id);
          if (
            checkedUpcomingCalendarAppointment(
              fresh,
              new Date(Date.now()).toISOString(),
              appointment.id,
            ).kind !== 'available'
          ) {
            await store.discardRemovedVisitTurn(session.id, -1, appointment.id);
            return;
          }
        }
        const resolved = resolveOverviewVisitFailureText({
          outcome: observed.outcome,
          session: liveSession,
        });
        if (!resolved.stopped) {
          publishFailure(session.id, appointment, resolved.text);
        }
      }
    } catch {
      if (acceptedCurrent())
        publishFailure(
          session.id,
          appointment,
          t('overview.widget.visit.failureUnknown'),
        );
    } finally {
      settlement?.close();
      starting.current = false;
      setPending(false);
    }
  };
  const scope =
    terminalResult?.appointmentId === appointment?.id
      ? terminalResult?.scope
      : undefined;
  return {
    pending,
    start,
    noEvidence: scope === 'no_supported_topic' ? undefined : scope,
    noSupportedTopic: scope === 'no_supported_topic',
  };
}
