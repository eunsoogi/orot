import type { Appointment } from '@orot/domain';
import { conversationIntentRequests } from '../../aiFeatures/integration/conversationIntent';
import type { ConversationScreenProps } from '../../ragConversation/ConversationScreenProps';
import { startExplicitVisitPreparation } from '../../ragConversation/conversationVisitDispatch';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import {
  canSelectConversationChoice,
  overviewChoiceOptions,
} from '../../ragConversation/selectConversationChoice';
import { setConversationEntryForSession } from '../../ragConversation/useConversationEntryIntent';

export function startOverviewVisitQuestions({
  store,
  appointment,
  sessionId,
  prepare,
  current,
}: {
  readonly store: ConversationSessions;
  readonly appointment: Appointment;
  readonly sessionId: number;
  readonly prepare: NonNullable<
    ConversationScreenProps['prepareVisitQuestions']
  >;
  readonly current: () => boolean;
}) {
  const snapshot = store.getSnapshot();
  const session = snapshot.sessions.find(item => item.id === sessionId);
  if (
    !current() ||
    snapshot.activeId !== sessionId ||
    !session ||
    !canSelectConversationChoice(store, session, overviewChoiceOptions)
  )
    return;
  setConversationEntryForSession(store, session.id, {
    intent: 'visit-questions',
    entryKey: `overview-visit:${session.id}:${appointment.id}`,
    appointmentId: appointment.id,
    directOverviewVisitRequest: true,
  });
  store.prepareEntry(session.id, conversationIntentRequests['visit-questions']);
  return startExplicitVisitPreparation(
    store,
    session.id,
    async (...args) => {
      if (!current() || args[2]?.aborted)
        return { status: 'failure', kind: 'cancelled' };
      return prepare(...args);
    },
    true,
  );
}
