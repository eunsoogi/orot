import { useLayoutEffect, useRef } from 'react';
import type { Appointment } from '@orot/domain';
import type { OverviewVisitQuestionAdmission } from '../../ragConversation/conversationVisitQuestions';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { subscribeLocalDataClear } from '../../storage/localDataClearEvents';
import { latestOverviewVisitMessage } from './overviewVisitDisplayReceipt';

export type OverviewVisitSettlementOwner = {
  readonly current: () => boolean;
  readonly admission: OverviewVisitQuestionAdmission;
  readonly settle: () => boolean;
  readonly close: () => void;
};

/** A started generation keeps its exact owner on any screen, until its
 * appointment, its conversation or the local data is gone. */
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
  }): OverviewVisitSettlementOwner {
    const controller = new AbortController();
    const { signal } = controller;
    const retire = () => controller.abort();
    const stopClear = subscribeLocalDataClear(retire);
    const scope = { appointment: input.appointment, store, controller };
    active.current = scope;
    const current = () =>
      !signal.aborted &&
      store.getSnapshot().sessions.some(row => row.id === input.sessionId) &&
      live.current.appointment === input.appointment &&
      live.current.store === store;
    let status: ReturnType<OverviewVisitQuestionAdmission['status']> =
      'pending';
    const listeners = new Set<() => void>();
    const admission: OverviewVisitQuestionAdmission = {
      status: () => status,
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    const end = (next: typeof status) => {
      status = next;
      for (const listener of [...listeners]) listener();
    };
    const retireAdmission = () => {
      if (status === 'pending') end('retired');
    };
    signal.addEventListener('abort', retireAdmission, { once: true });
    return {
      current,
      admission,
      close() {
        if (active.current === scope) active.current = undefined;
        stopClear();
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
        // Settle the exact accepted turn; its already-read records may change.
        const valid = current();
        end(valid ? 'verified' : 'retired');
        return valid;
      },
    };
  }
  return { capture };
}
