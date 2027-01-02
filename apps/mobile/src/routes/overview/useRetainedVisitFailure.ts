import { useSyncExternalStore } from 'react';
import type { Appointment } from '@orot/domain';
import { visitAppointmentRevision } from '../../agent/visitQuestions/visitAppointmentRevision';
import { createConversationListeners } from '../../ragConversation/conversationListeners';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { latestOverviewDisplayMessage } from '../../ragConversation/overviewLiveConversationTurn';

type Failure = Readonly<{
  scope: string;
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

/** Scope visit card failures to the exact conversation, visit revision, and latest turn. */
export function visitFailureScope(
  store: ConversationSessions,
  appointment: Appointment | null | undefined,
  sessionId: number | undefined,
): string | undefined {
  if (!appointment || sessionId === undefined) return undefined;
  const session = store
    .getSnapshot()
    .sessions.find(item => item.id === sessionId);
  if (!session) return undefined;
  const latestId = latestOverviewDisplayMessage(session)?.id;
  return `${sessionId}:${visitAppointmentRevision(appointment)}:${latestId ?? 'none'}`;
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
  const scope = visitFailureScope(store, appointment, sessionId);
  return {
    failure:
      failure && scope && failure.scope === scope ? failure.text : undefined,
    setFailure(text?: string, forAppointment = appointment) {
      if (sessionId === undefined) return;
      const next = visitFailureScope(store, forAppointment, sessionId);
      if (text && next) rows.set(sessionId, { scope: next, text });
      else if (!rows.delete(sessionId)) return;
      emit();
    },
  };
}
