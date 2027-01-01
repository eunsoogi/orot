import { useSyncExternalStore } from 'react';
import type { Appointment } from '@orot/domain';
import { createConversationListeners } from '../../ragConversation/conversationListeners';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';

type Failure = Readonly<{
  appointmentId: string;
  messageId: number | undefined;
  text: string;
}>;

const byStore = new WeakMap<
  ConversationSessions,
  ReturnType<typeof createVisitFailures>
>();
function createVisitFailures() {
  return {
    rows: new Map<number, Failure>(),
    ...createConversationListeners(),
  };
}

/** The card can remount while its last request settles. The notice follows
 * that session's exact unfinished reply and selected visit until a new press. */
export function useRetainedVisitFailure(
  store: ConversationSessions,
  appointment: Appointment | null | undefined,
  sessionId: number | undefined,
) {
  let retained = byStore.get(store);
  if (!retained) {
    retained = createVisitFailures();
    byStore.set(store, retained);
  }
  const { rows, subscribe, emit } = retained;
  const failure = useSyncExternalStore(subscribe, () =>
    sessionId === undefined ? undefined : rows.get(sessionId),
  );
  const latest = () =>
    store
      .getSnapshot()
      .sessions.find(session => session.id === sessionId)
      ?.messages.at(-1)?.id;
  return {
    failure:
      failure &&
      appointment?.id === failure.appointmentId &&
      latest() === failure.messageId
        ? failure.text
        : undefined,
    setFailure(text?: string) {
      if (sessionId === undefined) return;
      if (text && appointment)
        rows.set(sessionId, {
          appointmentId: appointment.id,
          messageId: latest(),
          text,
        });
      else if (!rows.delete(sessionId)) return;
      emit();
    },
  };
}
