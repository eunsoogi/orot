import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';

/** Only route retirement cancels this accepted write; AppState is not subscribed here. */
export function retryOwnedInitialPossibility(
  store: Pick<ConversationSessions, 'retrySave'>,
  id: number,
  turnId: string,
  owner: NavigationRouteOwnership,
  current: () => boolean,
  pending: { current: AbortController | undefined },
) {
  if (pending.current || !owner.isCurrent() || !current()) return;
  const controller = new AbortController();
  pending.current = controller;
  const checkRoute = () => {
    if (!owner.isCurrent()) controller.abort();
  };
  const unsubscribe = owner.subscribe(checkRoute);
  const owns = () =>
    !controller.signal.aborted && owner.isCurrent() && current();
  checkRoute();
  store
    .retrySave(id, { turnId, signal: controller.signal, current: owns })
    .catch(() => {})
    .finally(() => {
      unsubscribe();
      if (pending.current === controller) pending.current = undefined;
    });
}
