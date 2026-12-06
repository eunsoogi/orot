import type {
  ConversationSession,
  ConversationSessionOptions,
  ConversationSessions,
} from '../ragConversation/conversationSessionTypes';
import type { DailyReminderEntry } from './dailyReminderDelivery';
import { dailyReminderIntentStore } from './dailyReminderIntentStore';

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

/** The held tap is still the active, undismissed reminder intent. */
export async function heldReminder(entryKey: string) {
  const saved = await dailyReminderIntentStore.read();
  return Boolean(saved?.active && saved.entry.entryKey === entryKey);
}

/**
 * Resolve the reminder's own Conversation: its bound lease when it has one,
 * else the root row it was shown in, or the row that root newly attached.
 */
export function reminderTarget(
  input: {
    sessions: Pick<ConversationSessions, 'getSnapshot'>;
    retention?: ConversationSessionOptions['retention'];
  },
  entry: DailyReminderEntry,
  shown: number,
) {
  const owner = entry.conversationOwner;
  const existing = new Set(
    input.sessions.getSnapshot().sessions.map(row => row.id),
  );
  return () => {
    const { sessions, activeId } = input.sessions.getSnapshot();
    if (owner)
      return sessions.find(row => {
        const lease = input.retention?.activeLease(row.id);
        return lease?.id === owner.id && lease.version === owner.version;
      })?.id;
    // The root's own selection may attach a new row and show it; a row that
    // already existed is another Conversation and never becomes the target.
    if (!existing.has(activeId)) return activeId;
    return sessions.some(row => row.id === shown) ? shown : undefined;
  };
}
