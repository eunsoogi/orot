import { useRef } from 'react';
import type { Appointment } from '@orot/domain';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { useConversationPresentationSnapshot } from '../../ragConversation/useConversationPresentationSnapshot';
import { latestOverviewVisitMessage } from './overviewVisitAdmission';
import { overviewVisitMessageReceipt } from './overviewVisitDisplayReceipt';

export function useOverviewGeneratedVisitSelection(
  store: ConversationSessions,
  appointment: Appointment | null,
  canAccess: () => boolean,
) {
  const snapshot = useConversationPresentationSnapshot(store, canAccess);
  const session = snapshot.sessions.find(item => item.id === snapshot.activeId);
  const message = latestOverviewVisitMessage(
    session?.messages,
    appointment,
    item => {
      const admission = item.visitQuestions?.overviewAdmission;
      return (
        !item.restoredHistory &&
        (!admission || admission.status() === 'verified')
      );
    },
    { allowUnstored: true },
  );
  const receipt = message ? overviewVisitMessageReceipt(message) : undefined;
  const latest = useRef({ message, activeId: snapshot.activeId });
  latest.current = { message, activeId: snapshot.activeId };
  return { snapshot, session, message, receipt, latest };
}
