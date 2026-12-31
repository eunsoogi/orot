import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';

/** The press needs its route. The accepted write goes on, on any screen. */
export function retryOwnedInitialPossibility(
  store: Pick<ConversationSessions, 'retrySave'>,
  id: number,
  turnId: string,
  owner: NavigationRouteOwnership,
  current: () => boolean,
  owned: () => boolean,
  pending: { current: AbortController | undefined },
) {
  if (pending.current || !owner.isCurrent() || !current()) return;
  const controller = new AbortController();
  pending.current = controller;
  const owns = () => !controller.signal.aborted && owned();
  store
    .retrySave(id, { turnId, signal: controller.signal, current: owns })
    .catch(() => {})
    .finally(() => {
      if (pending.current === controller) pending.current = undefined;
    });
}
