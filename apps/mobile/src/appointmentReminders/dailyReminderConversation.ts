import { todayIdentity } from '../aiFeatures/integration/dailyReportTodayIdentity';
import { dailyReminderPromptRendezvous } from './dailyReminderPromptRendezvous';
import {
  createDailyReminderConversationOwner,
  STORED_REMINDER_CARD,
} from './dailyReminderConversationOwner';
import { replyFocus } from '../replyNotifications/replyFocus';
import {
  DailyReminderHistoryPending,
  heldReminder,
  reminderTarget,
} from './dailyReminderHistoryRecovery';
import { createNotificationHistoryRetry } from '../ragConversation/notificationHistoryRetry';
import { createDailyReportIdentity } from '@orot/domain';
import type { ConversationSessions } from '../ragConversation/conversationSessions';
import type { NavigationController } from '../navigation/navigationController';
import type { AppNavigationRoute } from '../routes/appNavigationRoute';
import type { ConversationSessionOptions } from '../ragConversation/conversationSessionTypes';
import type { DailyReminderEntry } from './dailyReminderDelivery';

/** A reminder of today reuses the canonical root, which shows the summary of
 * today. A reminder of another day opens the Conversation screen at its card,
 * which shows the summary of that day. Only new entries of today can offer the
 * normal report action. */
export function createDailyReminderConversation(input: {
  controller: NavigationController<AppNavigationRoute>;
  sessions: ConversationSessions;
  confirm: (
    key: string,
  ) => Promise<'approved' | 'declined' | 'unavailable' | 'busy'>;
  openRoot?: (key: string) => boolean;
  canEnter?: () => boolean;
  isCurrent?: () => boolean;
  retention?: ConversationSessionOptions['retention'];
  signal?: AbortSignal;
  claimPrompt?: (deliveredAt: string, reportKey: string) => Promise<boolean>;
  promptAllowed?: () => boolean;
  capturePromptRoot?: () => () => boolean;
  isHeld?: (entryKey: string) => Promise<boolean>;
}) {
  let currentEntry = () => false;
  const resolveOwner = createDailyReminderConversationOwner({
    sessions: input.sessions,
    retention: input.retention,
    isCurrent: () => currentEntry(),
    signal: input.signal ?? new AbortController().signal,
  });
  const retryHistory = createNotificationHistoryRetry(input.sessions);
  return async (
    entry: DailyReminderEntry,
    prepareFresh?: (offer: () => void) => void,
  ) => {
    if (
      !input.openRoot ||
      input.canEnter?.() === false ||
      input.isCurrent?.() === false
    )
      return 'busy' as const;
    const before = input.controller.getSnapshot();
    const startingActive = input.sessions.getSnapshot().activeId;
    const current = () => {
      const snapshot = input.controller.getSnapshot();
      return (
        input.canEnter?.() !== false &&
        input.isCurrent?.() !== false &&
        !snapshot.isTransitioning &&
        snapshot.currentRoute.key === before.currentRoute.key &&
        input.sessions.getSnapshot().activeId === startingActive
      );
    };
    currentEntry = current;
    // The route that was approved is still the current one when this runs.
    const openTranscript = () =>
      before.currentRoute.name === 'conversation-follow-up' ||
      Boolean(input.controller.push('conversation-follow-up'));
    const focusCard = () => replyFocus.set({ messageId: entry.entryKey });
    const decision = await input.confirm(before.currentRoute.key);
    if (decision !== 'approved') return decision;
    if (!current()) return 'busy' as const;
    let owner: number;
    try {
      const resolved = await resolveOwner(entry);
      if (resolved === STORED_REMINDER_CARD) {
        retryHistory.release(entry.entryKey);
        // Reading only: the card, its result and the active conversation stay.
        if (!current() || !openTranscript()) return 'busy' as const;
        focusCard();
        return 'opened' as const;
      }
      owner = resolved;
    } catch (error) {
      // A redelivery replaces or ends the watch an earlier delivery started.
      retryHistory.release(entry.entryKey);
      if (!(error instanceof DailyReminderHistoryPending)) throw error;
      // Show the canonical history and its Retry action while keeping the tap
      // in the inbox. No report action is admitted until that history is ready.
      if (current()) {
        input.openRoot(before.currentRoute.key);
        // A failed first read of this reminder's own Conversation gets the
        // shared notification Retry once, only while the tap is still held,
        // bound to the lease recorded for it even on the first tap.
        const recorded = error.owner ?? entry.conversationOwner;
        retryHistory.watch(entry.entryKey, {
          target: reminderTarget(input, recorded, startingActive),
          held: () => (input.isHeld ?? heldReminder)(entry.entryKey),
          signal: input.signal,
        });
      }
      return 'deferred' as const;
    }
    retryHistory.release(entry.entryKey);
    if (!current()) return 'busy' as const;
    // The delivery zone is unknown; preserve the existing observed-zone basis and warning.
    const identity = createDailyReportIdentity(
      entry.selectedRequest?.localDate ?? entry.dateInObservedTimeZone,
      entry.selectedRequest?.timeZone ?? entry.observedTimeZone,
    );
    // Judged once, so that the place and the offer agree across midnight.
    const isToday = identity.key === todayIdentity()?.key;
    const retained = input.sessions
      .getSnapshot()
      .sessions.find(session => session.id === owner)
      ?.taskCards?.find(card => card.id === entry.entryKey);
    if (retained && retained.task.kind !== 'daily_report')
      return 'unavailable' as const;
    // A user may have explicitly selected another day after a failed inbox acknowledgement.
    // Reopening that same retained card must never overwrite its choice or committed result.
    const canRequestFresh =
      !retained &&
      prepareFresh &&
      input.capturePromptRoot &&
      input.promptAllowed?.() &&
      !entry.selectedRequest &&
      isToday;
    const savePreparation = () =>
      input.sessions.saveTaskCard(owner, entry.entryKey, {
        kind: 'daily_report',
        identity,
        reminder: true,
      });
    if (!retained && !canRequestFresh) await savePreparation();
    if (
      !current() ||
      !(isToday ? input.openRoot(before.currentRoute.key) : openTranscript())
    )
      return 'busy' as const;
    if (input.canEnter?.() === false || input.isCurrent?.() === false)
      return 'busy' as const;
    input.sessions.select(owner);
    if (input.canEnter?.() === false || input.isCurrent?.() === false)
      return 'busy' as const;
    if (!isToday) focusCard();
    if (canRequestFresh && prepareFresh) {
      const root = input.controller.getSnapshot();
      const rootCurrent = input.capturePromptRoot?.();
      const lease = input.retention?.activeLease(owner);
      const stillOwned = (): boolean => {
        const navigation = input.controller.getSnapshot();
        const currentLease = input.retention?.activeLease(owner);
        // A settled transition can republish the same stack while the intent
        // write finishes. A changed stack, lease or tab epoch loses the handoff.
        return (
          !input.signal?.aborted &&
          input.isCurrent?.() !== false &&
          rootCurrent?.() === true &&
          !navigation.isTransitioning &&
          navigation.routes === root.routes &&
          input.sessions.getSnapshot().activeId === owner &&
          (!input.retention ||
            (lease != null &&
              currentLease?.id === lease.id &&
              currentLease.version === lease.version)) &&
          identity.key === todayIdentity()?.key
        );
      };
      if (!stillOwned()) return 'busy' as const;
      // A failed root commit leaves the live tap pending; never burn its
      // durable at-most-once receipt before the root can actually accept it.
      let fresh = false;
      try {
        fresh =
          (await input.claimPrompt?.(entry.deliveredAt, identity.key)) === true;
      } catch {
        // Missing protected proof leaves only the existing preparation card.
      }
      if (input.canEnter?.() === false || !stillOwned()) return 'busy' as const;
      if (!fresh) await savePreparation();
      else
        prepareFresh(() => {
          if (input.canEnter?.() !== false && stillOwned()) {
            dailyReminderPromptRendezvous(input.sessions).offer({
              sessionId: owner,
              reportIdentity: identity,
              rootKey: root.currentRoute.key,
              isCurrent: stillOwned,
            });
          }
        });
    }
    return 'opened' as const;
  };
}
