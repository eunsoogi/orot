import type { ConversationSessions } from '../ragConversation/conversationSessions';
import type { ConversationSessionOptions } from '../ragConversation/conversationSessionTypes';
import type { DailyReminderEntry } from './dailyReminderDelivery';
import {
  dailyReminderIntentStore,
  validDailyReminderConversationOwner,
} from './dailyReminderIntentStore';
import {
  DailyReminderHistoryPending,
  reminderHistoryPending,
} from './dailyReminderHistoryRecovery';

/** The reminder's card is read at its place in the joined history. */
export const STORED_REMINDER_CARD = 'stored-card';

/** Bind before card persistence so a retry cannot move one notification into another session. */
export function createDailyReminderConversationOwner(input: {
  sessions: ConversationSessions;
  retention?: ConversationSessionOptions['retention'];
  isCurrent: () => boolean;
  signal: AbortSignal;
}) {
  // Only standalone memory-only callers use numeric identities; production never downgrades.
  const memoryOwners = new Map<string, number>();
  function assertCurrent() {
    if (input.signal.aborted || !input.isCurrent())
      throw new Error('Reminder owner is no longer current.');
  }
  function sessionFor(id: number) {
    assertCurrent();
    const session = input.sessions
      .getSnapshot()
      .sessions.find(value => value.id === id);
    if (
      !session ||
      session.quarantined ||
      session.leaseRefreshRequired ||
      session.busy
    )
      throw new Error('Reminder conversation is unavailable.');
    return session;
  }
  function available(
    id: number,
    owner?: DailyReminderEntry['conversationOwner'],
  ) {
    const session = sessionFor(id);
    // A held read carries the lease already recorded for this reminder, so
    // its one automatic retry stays bound to that exact lease.
    if (reminderHistoryPending(session))
      throw new DailyReminderHistoryPending(owner);
    return session;
  }
  return async function resolve(
    entry: DailyReminderEntry,
  ): Promise<number | typeof STORED_REMINDER_CARD> {
    assertCurrent();
    let owner = entry.conversationOwner;
    if (owner !== undefined && !validDailyReminderConversationOwner(owner))
      throw new Error('Invalid reminder conversation owner');
    const retention = input.retention;
    if (!retention) {
      if (owner) throw new Error('Protected reminder storage is unavailable.');
      const id =
        memoryOwners.get(entry.entryKey) ??
        input.sessions.getSnapshot().activeId;
      available(id);
      memoryOwners.set(entry.entryKey, id);
      return id;
    }
    if (!owner) {
      const id = input.sessions.getSnapshot().activeId;
      const session = sessionFor(id);
      let lease = retention.activeLease(id);
      if (!lease) {
        available(id);
        if (!retention.beginSession)
          throw new Error('Protected reminder storage is unavailable.');
        lease = await retention.beginSession(id, input.signal);
      }
      sessionFor(id);
      const activeLease = retention.activeLease(id);
      if (activeLease?.id !== lease.id || activeLease.version !== lease.version)
        throw new Error('Reminder conversation lease changed.');
      owner = { ...lease, createdAt: session.createdAt };
      if (!validDailyReminderConversationOwner(owner))
        throw new Error('Invalid reminder conversation owner');
      // Retain the exact lease even during a held read, before another active
      // session can capture this intent or any preparation card can be saved.
      await dailyReminderIntentStore.write({
        entry: { ...entry, conversationOwner: owner },
        active: true,
      });
      sessionFor(id);
      const committedLease = retention.activeLease(id);
      if (
        committedLease?.id !== owner.id ||
        committedLease.version !== owner.version
      )
        throw new Error('Reminder conversation lease changed.');
      available(id, owner);
      return id;
    }
    // A reminder card that is stored in an earlier conversation stays there.
    // Without one, the card belongs to the conversation that is current now.
    if (await retention.isEarlierConversation?.(owner.id)) {
      const stored = await retention.hasStoredTaskCard?.(owner, entry.entryKey);
      assertCurrent();
      if (stored) return STORED_REMINDER_CARD;
      return resolve({ ...entry, conversationOwner: undefined });
    }
    const existing = input.sessions.getSnapshot().sessions.find(session => {
      const lease = retention.activeLease(session.id);
      return lease?.id === owner.id && lease.version === owner.version;
    });
    const id =
      existing?.id ??
      (await input.sessions.attachExisting(
        owner.id,
        owner.version,
        owner.createdAt,
        false,
        input.isCurrent,
        input.signal,
      ));
    const session = available(id, owner);
    const lease = retention.activeLease(id);
    if (lease?.id !== owner.id || lease.version !== owner.version)
      throw new Error('Reminder conversation lease changed.');
    // A card above the loaded pages is stored too. It is not written again.
    if (
      !session.taskCards?.some(card => card.id === entry.entryKey) &&
      (await retention.hasStoredTaskCard?.(owner, entry.entryKey))
    ) {
      assertCurrent();
      return STORED_REMINDER_CARD;
    }
    return id;
  };
}
