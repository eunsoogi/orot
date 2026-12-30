import { useLayoutEffect, useRef } from 'react';
import type { Appointment } from '@orot/domain';
import type { OverviewVisitQuestionAdmission } from '../../ragConversation/conversationVisitQuestions';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { reportConversationNavigation } from '../../ragConversation/reportConversationNavigation';
import { createLinkedAbortController } from '../../aiFeatures/integration/linkedAbortController';
import { latestOverviewVisitMessage } from './overviewVisitDisplayReceipt';

export type OverviewVisitSettlementOwner = {
  readonly current: () => boolean;
  readonly admission: OverviewVisitQuestionAdmission;
  readonly settle: () => boolean;
  readonly close: () => void;
};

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
      }
    | undefined
  >(undefined);
  useLayoutEffect(() => {
    const captured = active.current;
    if (
      captured &&
      (captured.store !== store || captured.appointment !== appointment)
    )
      captured.controller.abort();
  }, [appointment, store]);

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
    const scope = { appointment: input.appointment, store, controller };
    active.current = scope;
    const current = () =>
      !signal.aborted &&
      navigation.current() &&
      store.getSnapshot().activeId === input.sessionId &&
      live.current.appointment === input.appointment &&
      live.current.store === store;
    let status: ReturnType<OverviewVisitQuestionAdmission['status']> =
      'pending';
    const admission = { status: () => status };
    const retireAdmission = () => {
      if (status === 'pending') status = 'retired';
    };
    if (signal.aborted) retireAdmission();
    else signal.addEventListener('abort', retireAdmission, { once: true });
    return {
      current,
      admission,
      close() {
        if (active.current === scope) active.current = undefined;
        input.presentation.removeEventListener('abort', retire);
        navigation.finish(false, () => {});
        dispose();
        retire();
      },
      settle() {
        const session = store
          .getSnapshot()
          .sessions.find(row => row.id === input.sessionId);
        // The exact in-memory turn carries its own Home display receipt, even
        // if the original widget has been unmounted. Never withdraw another turn.
        const message = latestOverviewVisitMessage(
          session?.messages,
          input.appointment,
          item => item.visitQuestions?.overviewAdmission === admission,
        );
        if (!message) return false;
        status = current() ? 'verified' : 'retired';
        return status === 'verified';
      },
    };
  }
  return { capture };
}
