import type { ConversationSessions } from '../ragConversation/conversationSessions';
import type { ConversationSessionOptions } from '../ragConversation/conversationSessionTypes';
import type { NavigationController } from '../navigation/navigationController';
import type { AppNavigationRoute } from '../routes/appNavigationRoute';
import type { ReplyIdentity } from './replyNotificationCoordinator';
import { visibleSavedHistoryDisplay } from '../ragConversation/conversationSavedHistoryDisplay';
import { replyFocus } from './replyFocus';
import { validConversationReportTarget } from '../storage/conversationReportTarget';
import type { createReplyReadiness } from './replyReadiness';
import { createNotificationHistoryRetry } from '../ragConversation/notificationHistoryRetry';

/** Resolve the exact protected reply before selecting a session; no send operation is involved. */
export function createReplyOpen(input: {
  controller: NavigationController<AppNavigationRoute>;
  sessions: ConversationSessions;
  retention: ConversationSessionOptions['retention'];
  read(identity: ReplyIdentity): Promise<{ createdAt: string } | null>;
  canEnter(): boolean;
  isCurrent?(): boolean;
  signal?: AbortSignal;
  onReplyOpened?: () => void;
  openConversationRoot?: (routeKey: string) => boolean;
  readiness?: ReturnType<typeof createReplyReadiness>;
  confirm(
    routeKey: string,
  ): Promise<'approved' | 'declined' | 'unavailable' | 'busy'>;
}) {
  const retryHistory = createNotificationHistoryRetry(input.sessions);
  /** Show the joined history. The current conversation stays the active one, so
   * whatever is typed, spoken or saved there belongs to it. */
  const openTranscript = () =>
    input.controller.getSnapshot().currentRoute.name ===
      'conversation-follow-up' ||
    input.controller.push('conversation-follow-up');
  return async (
    identity: ReplyIdentity,
  ): Promise<'opened' | 'missing' | 'deferred' | 'cancelled'> => {
    const currentOwner = input.isCurrent ?? (() => true);
    if (!currentOwner() || !input.canEnter() || !input.retention)
      return 'deferred';
    try {
      const answer = await input.read(identity);
      if (!currentOwner() || !input.canEnter()) return 'deferred';
      if (!answer) return 'missing';
      const before = input.controller.getSnapshot();
      const decision = await input.confirm(before.currentRoute.key);
      if (!currentOwner()) return 'deferred';
      if (decision === 'declined') return 'cancelled';
      if (!input.canEnter()) return 'deferred';
      const afterConfirm = input.controller.getSnapshot();
      // Consume our guard's own publications, but preserve the route that was approved.
      input.readiness?.navigation(
        decision === 'unavailable' &&
          afterConfirm.currentRoute.key === before.currentRoute.key
          ? afterConfirm
          : {
              currentRoute: before.currentRoute,
              isTransitioning:
                decision === 'busy' || afterConfirm.isTransitioning,
            },
      );
      if (decision !== 'approved') return 'deferred';
      const earlier = await input.retention.isEarlierConversation?.(
        identity.sessionId,
      );
      if (earlier) {
        const proof = await input.read(identity);
        const now = input.controller.getSnapshot();
        if (!currentOwner() || !input.canEnter()) return 'deferred';
        if (!proof) return 'missing';
        if (
          now.isTransitioning ||
          now.currentRoute.key !== before.currentRoute.key ||
          !openTranscript() ||
          !currentOwner() ||
          !input.canEnter()
        )
          return 'deferred';
        replyFocus.set({ messageId: identity.messageId });
        input.onReplyOpened?.();
        return 'opened';
      }
      const existing = input.sessions.getSnapshot().sessions.find(session => {
        const lease = input.retention?.activeLease(session.id);
        return (
          lease?.id === identity.sessionId &&
          lease.version === identity.sessionVersion
        );
      });
      const sessionId =
        existing?.id ??
        (await input.sessions.attachExisting(
          identity.sessionId,
          identity.sessionVersion,
          answer.createdAt,
          false,
          currentOwner,
          input.signal,
        ));
      if (!currentOwner() || !input.canEnter()) return 'deferred';
      let session = input.sessions
        .getSnapshot()
        .sessions.find(value => value.id === sessionId);
      const delivery = `${identity.sessionId}:${identity.messageId}`;
      if (await retryHistory.now(delivery, sessionId, input.signal)) {
        if (!currentOwner() || !input.canEnter()) return 'deferred';
        session = input.sessions
          .getSnapshot()
          .sessions.find(value => value.id === sessionId);
      }
      input.readiness?.session(identity);
      if (session?.busy || session?.restoring || session?.restoreFailed) {
        return 'deferred';
      }
      const message = session?.messages.find(
        candidate =>
          candidate.role === 'assistant' &&
          (identity.purpose === 'interruption'
            ? candidate.incomplete &&
              candidate.toolMessageId === identity.messageId
            : candidate.retainedTurnId === identity.messageId),
      );
      // After a restart the reply is a stored row and not a live message.
      const saved =
        !message && session ? visibleSavedHistoryDisplay(session) : undefined;
      if (!message && !saved) return 'missing';
      const stored = saved?.find(
        item => item.row.id === identity.messageId,
      )?.row;
      const latest = await input.read(identity);
      if (!currentOwner() || !input.canEnter()) return 'deferred';
      if (!latest) return 'missing';
      // The retained lease and reply can change while protected storage is awaited.
      if (input.readiness?.sessionChanged(identity)) {
        input.readiness.waitForSession(identity);
        return 'deferred';
      }
      const current = input.controller.getSnapshot();
      if (current.isTransitioning)
        input.readiness?.navigation({
          currentRoute: before.currentRoute,
          isTransitioning: true,
        });
      if (
        !currentOwner() ||
        !input.canEnter() ||
        current.isTransitioning ||
        current.currentRoute.key !== before.currentRoute.key
      )
        return 'deferred';
      // Only validated restored metadata identifies a daily completion, never notification text.
      const dailyCompletion =
        identity.purpose !== 'interruption' &&
        validConversationReportTarget(
          message
            ? message.dailyReport
            : stored?.kind === 'answer' && stored.dailyReport,
        );
      if (dailyCompletion) {
        if (!input.openConversationRoot?.(before.currentRoute.key))
          return 'deferred';
      } else if (!openTranscript()) return 'deferred';
      // Navigation and selection publish synchronously and can replace this observer.
      if (!currentOwner() || !input.canEnter()) return 'deferred';
      input.sessions.select(sessionId);
      if (!currentOwner() || !input.canEnter()) return 'deferred';
      // No session is named: entering the screen can start a new conversation
      // for a changed model, and its joined history reaches the reply as well.
      if (identity.purpose !== 'interruption' || !message)
        replyFocus.set({ messageId: identity.messageId });
      if (!currentOwner() || !input.canEnter()) return 'deferred';
      input.onReplyOpened?.();
      return 'opened';
    } catch {
      // Protected data and transient restoration failures leave the durable inbox untouched.
      return 'deferred';
    }
  };
}
