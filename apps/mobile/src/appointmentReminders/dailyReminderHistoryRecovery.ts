import type {
  ConversationSession,
  ConversationSessionOptions,
  ConversationSessions,
} from '../ragConversation/conversationSessionTypes';
import type { DailyReminderEntry } from './dailyReminderDelivery';
import { dailyReminderIntentStore } from './dailyReminderIntentStore';

type Owner = DailyReminderEntry['conversationOwner'];

export class DailyReminderHistoryPending extends Error {
  /** The exact lease already recorded for this reminder, when it has one. */
  constructor(readonly owner?: Owner) {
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
 * Resolve the reminder's own Conversation. A recorded owner names one exact
 * lease (id and version); no other row or version is ever the target. Before
 * any lease is recorded, it is the root row it was shown in, or the first new
 * row that root's own selection attached and shows.
 */
export function reminderTarget(
  input: {
    sessions: Pick<ConversationSessions, 'getSnapshot'>;
    retention?: ConversationSessionOptions['retention'];
  },
  owner: Owner,
  shown: number,
) {
  // Rows that are not this reminder's: those that already existed, and any
  // row first published without being shown (a notification attaches its
  // row hidden and selects it later).
  const foreign = new Set(
    input.sessions.getSnapshot().sessions.map(row => row.id),
  );
  let attached: number | undefined;
  return () => {
    const { sessions, activeId } = input.sessions.getSnapshot();
    if (owner)
      return sessions.find(row => {
        const lease = input.retention?.activeLease(row.id);
        return lease?.id === owner.id && lease.version === owner.version;
      })?.id;
    // Only the new row that the shown root's own pending selection attached
    // and showed at once is adopted; any other row is another Conversation.
    if (
      attached === undefined &&
      !foreign.has(activeId) &&
      sessions.find(row => row.id === shown)?.modelSelectionPending
    )
      attached = activeId;
    for (const row of sessions) if (row.id !== attached) foreign.add(row.id);
    if (attached !== undefined)
      return attached === activeId ? attached : undefined;
    return sessions.some(row => row.id === shown) ? shown : undefined;
  };
}
