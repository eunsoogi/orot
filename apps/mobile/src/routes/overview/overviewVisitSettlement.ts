import { useLayoutEffect, useRef } from 'react';
import type { Appointment } from '@orot/domain';
import type { DisplayMessage } from '../../ragConversation/conversationDisplayMessage';
import type { OverviewVisitQuestionAdmission } from '../../ragConversation/conversationVisitQuestions';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { reportConversationNavigation } from '../../ragConversation/reportConversationNavigation';
import { createLinkedAbortController } from '../../aiFeatures/integration/linkedAbortController';
import { pendingPresentationRead } from '../../storage/pendingPresentationRead';
import { checkedUpcomingCalendarAppointment } from '../../agent/visitQuestions/appointmentFreshness';
import { latestOverviewVisitMessage } from './overviewVisitDisplayReceipt';

export type OverviewVisitSettlementOutcome =
  'verified' | 'rejected' | 'retired' | 'visit_removed';

export type OverviewVisitSettlementOwner = {
  readonly current: () => boolean;
  readonly admission: OverviewVisitQuestionAdmission;
  readonly holdScopedRetention: (release: () => Promise<void>) => boolean;
  readonly settle: (
    loadAppointmentById?: (id: string) => Promise<Appointment | null>,
  ) => Promise<OverviewVisitSettlementOutcome>;
  readonly close: () => void;
};

/** Only the unfinished evidence read follows the existing protected
 * presentation-read policy; the accepted model request is never repeated. */
function checkCitations(
  message: DisplayMessage,
  owner: { signal: AbortSignal; current: () => boolean },
) {
  const visit = message.visitQuestions;
  if (!visit || !owner.current()) return Promise.resolve(false);
  const references = new Set(
    visit.review.items.flatMap(({ origin, question }) =>
      origin === 'candidate' ? question.citations : [],
    ),
  );
  if (!references.size) return Promise.resolve(true);
  return new Promise<boolean>(resolve => {
    let finished = false;
    let stop: (() => void) | undefined;
    const finish = (valid: boolean) => {
      if (finished) return;
      finished = true;
      owner.signal.removeEventListener('abort', abort);
      stop?.();
      resolve(valid);
    };
    const abort = () => finish(false);
    owner.signal.addEventListener('abort', abort, { once: true });
    stop = pendingPresentationRead(
      async attempt => {
        for (const reference of references) {
          if (attempt.aborted) return;
          if (!owner.current()) return finish(false);
          const valid = await visit.validateSource(reference, attempt);
          if (attempt.aborted) return;
          if (!owner.current() || !valid) return finish(false);
        }
        finish(owner.current());
      },
      () => finish(false),
      true,
    );
    if (finished) stop();
    else if (owner.signal.aborted) abort();
  });
}

/** A generation accepted by the selected screen keeps its exact owner until
 * actual route, conversation, appointment or local-data retirement. The
 * phase-sensitive gesture that began it is not a settlement authorization. */
export function useOverviewVisitSettlement(
  appointment: Appointment | null,
  store: ConversationSessions,
) {
  const live = useRef({ appointment, store });
  live.current = { appointment, store };
  const active = useRef<
    | {
        appointment: Appointment;
        store: ConversationSessions;
        controller: AbortController;
        watchingVisitSwitch: boolean;
      }
    | undefined
  >(undefined);
  useLayoutEffect(() => {
    const captured = active.current;
    if (
      captured &&
      (captured.store !== store ||
        (captured.watchingVisitSwitch &&
          appointment?.id !== captured.appointment.id))
    )
      captured.controller.abort();
  }, [appointment?.id, store]);

  function capture(input: {
    sessionId: number;
    appointment: Appointment;
    action: AbortSignal;
    presentation: AbortSignal;
  }): OverviewVisitSettlementOwner {
    const { controller, dispose } = createLinkedAbortController(input.action);
    const { signal } = controller;
    const retire = () => controller.abort();
    if (input.presentation.aborted) retire();
    else input.presentation.addEventListener('abort', retire, { once: true });
    const navigation = reportConversationNavigation(store, controller);
    const scope = {
      appointment: input.appointment,
      store,
      controller,
      watchingVisitSwitch: false,
    };
    active.current = scope;
    const current = () =>
      !signal.aborted &&
      navigation.current() &&
      store.getSnapshot().activeId === input.sessionId &&
      (!scope.watchingVisitSwitch ||
        live.current.appointment?.id === input.appointment.id) &&
      live.current.store === store;
    let status: ReturnType<OverviewVisitQuestionAdmission['status']> =
      'pending';
    const admission = { status: () => status };
    let releaseScope: (() => Promise<void>) | undefined;
    const releaseScopedRetention = () => {
      const release = releaseScope;
      releaseScope = undefined;
      release?.();
    };
    const retireAdmission = () => {
      if (status === 'pending') status = 'retired';
      releaseScopedRetention();
    };
    if (signal.aborted) retireAdmission();
    else signal.addEventListener('abort', retireAdmission, { once: true });
    return {
      current,
      admission,
      holdScopedRetention(release) {
        if (releaseScope || status !== 'pending' || !current()) return false;
        releaseScope = release;
        return true;
      },
      close() {
        if (active.current === scope) active.current = undefined;
        input.presentation.removeEventListener('abort', retire);
        navigation.finish(false, () => {});
        dispose();
        retire();
      },
      async settle(loadAppointmentById) {
        // Begin watching visit switches only when settlement starts on this visit
        // so switching away during generation can still restore on return.
        if (live.current.appointment?.id === input.appointment.id)
          scope.watchingVisitSwitch = true;
        const session = store
          .getSnapshot()
          .sessions.find(row => row.id === input.sessionId);
        // The exact in-memory turn carries its own Home display receipt, even
        // if the original widget has been unmounted or storage failed.
        const message = latestOverviewVisitMessage(
          session?.messages,
          input.appointment,
          item => item.visitQuestions?.overviewAdmission === admission,
          { allowUnstored: true },
        );
        if (!message) return current() ? 'rejected' : 'retired';
        let freshAppointment: Appointment | null = null;
        if (loadAppointmentById) {
          freshAppointment = await loadAppointmentById(input.appointment.id);
          if (
            checkedUpcomingCalendarAppointment(
              freshAppointment,
              new Date(Date.now()).toISOString(),
              input.appointment.id,
            ).kind !== 'available'
          ) {
            await store.discardRemovedVisitTurn(
              input.sessionId,
              message.id,
              input.appointment.id,
              message.retainedTurnId,
              message.toolMessageId,
            );
            status = 'retired';
            return 'visit_removed';
          }
        }
        const valid =
          current() && (await checkCitations(message, { signal, current }));
        if (valid && current()) {
          if (freshAppointment)
            store.updateVisitAppointment(
              input.sessionId,
              message.id,
              freshAppointment,
            );
          status = 'verified';
          return 'verified';
        }
        status = current() ? 'rejected' : 'retired';
        return status;
      },
    };
  }
  return { capture };
}
