import type { ConversationSessions } from '../ragConversation/conversationSessions';
import type { ConversationSessionOptions } from '../ragConversation/conversationSessionTypes';
import type { NavigationController } from '../navigation/navigationController';
import type { AppNavigationRoute } from '../routes/appNavigationRoute';
import type { ReplyIdentity } from './replyNotificationCoordinator';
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
      if (!message) return 'missing';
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
        validConversationReportTarget(message.dailyReport);
      if (dailyCompletion) {
        if (!input.openConversationRoot?.(before.currentRoute.key))
          return 'deferred';
      } else if (
        current.currentRoute.name !== 'conversation-follow-up' &&
        !input.controller.push('conversation-follow-up')
      )
        return 'deferred';
      // Navigation and selection publish synchronously and can replace this observer.
      if (!currentOwner() || !input.canEnter()) return 'deferred';
      input.sessions.select(sessionId);
      if (!currentOwner() || !input.canEnter()) return 'deferred';
      if (identity.purpose !== 'interruption')
        replyFocus.set({ sessionId, messageId: identity.messageId });
      if (!currentOwner() || !input.canEnter()) return 'deferred';
      input.onReplyOpened?.();
      return 'opened';
    } catch {
      // Protected data and transient restoration failures leave the durable inbox untouched.
      return 'deferred';
    }
  };
}
