import {
  useCallback,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from 'react';
import { AppState } from 'react-native';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import {
  ConversationHistoryContent,
  type ConversationHistoryCallbacks,
} from './ConversationHistoryScreen';
import type { ConversationSessions } from './conversationSessions';

type RouteProps = Omit<ConversationHistoryCallbacks, 'onBack'> & {
  readonly store: ConversationSessions;
  readonly ownership: NavigationRouteOwnership;
  readonly onBack: () => void | Promise<boolean>;
};

/** A shell-owned screen for the already mounted Conversation store. */
export function ConversationHistoryRoute(props: RouteProps) {
  const { ownership } = props;
  const current = useSyncExternalStore(
    ownership.subscribe,
    ownership.isCurrent,
  );
  // Retire native callbacks with the visible body when another route covers it.
  return current ? <CurrentHistoryRoute {...props} /> : null;
}

function CurrentHistoryRoute({
  store,
  ownership,
  onBack,
  onOpenSelectedSession,
  ...savedActions
}: RouteProps) {
  const route = useRef<{
    owner: NavigationRouteOwnership;
    returning: boolean;
  } | null>(null);
  useLayoutEffect(() => {
    const token = { owner: ownership, returning: false };
    route.current = token;
    return () => {
      if (route.current === token) route.current = null;
    };
  }, [ownership]);
  const canAct = useCallback(() => {
    const token = route.current;
    return (
      token?.owner === ownership &&
      !token.returning &&
      ownership.isCurrent() &&
      AppState.currentState === 'active'
    );
  }, [ownership]);
  return (
    <ConversationHistoryContent
      {...savedActions}
      store={store}
      canAct={canAct}
      onOpenSelectedSession={
        onOpenSelectedSession &&
        (() => {
          if (canAct()) onOpenSelectedSession();
        })
      }
      onBack={() => {
        const token = route.current;
        if (!token || !canAct()) return;
        token.returning = true;
        const retryable = () => {
          if (route.current === token) token.returning = false;
        };
        try {
          Promise.resolve(onBack()).then(result => {
            if (result === false) retryable();
          }, retryable);
        } catch {
          retryable();
        }
      }}
    />
  );
}
