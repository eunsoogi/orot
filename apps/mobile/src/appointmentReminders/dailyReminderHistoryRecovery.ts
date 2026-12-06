import type {
  ConversationSession,
  ConversationSessions,
} from '../ragConversation/conversationSessionTypes';

export class DailyReminderHistoryPending extends Error {
  constructor() {
    super('Reminder conversation history is unavailable.');
  }
}

export function reminderHistoryPending(session: ConversationSession) {
  return (
    session.restoring ||
    session.restoreFailed ||
    session.historyRetryPending ||
    session.modelSelectionPending ||
    // A failed selection has no usable History yet; its Retry reselects.
    session.modelSelectionFailed
  );
}

/** Wake the durable inbox only when the same active history becomes usable. */
export function observeDailyReminderHistory(
  sessions: ConversationSessions,
  onReady: () => void,
) {
  const active = () => {
    const snapshot = sessions.getSnapshot();
    return snapshot.sessions.find(row => row.id === snapshot.activeId);
  };
  let previous = active();
  return sessions.subscribe(() => {
    const next = active();
    const recovered =
      previous &&
      next &&
      previous.id === next.id &&
      // A protected refresh publishes History before it clears the lease fence.
      (reminderHistoryPending(previous) || previous.leaseRefreshRequired) &&
      !reminderHistoryPending(next) &&
      !next.quarantined &&
      !next.leaseRefreshRequired;
    previous = next;
    if (recovered) onReady();
  });
}
