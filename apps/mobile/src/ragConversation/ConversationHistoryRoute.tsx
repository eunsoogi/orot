import {
  useCallback,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from 'react';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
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
    retire?: () => void;
  } | null>(null);
  useLayoutEffect(() => {
    const token: NonNullable<typeof route.current> = {
      owner: ownership,
      returning: false,
    };
    route.current = token;
    return () => {
      token.retire?.();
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
  const onDeleteOwnedSession = (id: number) => {
    const token = route.current;
    if (!token || !canAct()) return;
    const state = store.getSnapshot();
    if (!state.sessions.some(item => item.id === id)) return;
    if (state.activeId !== id) {
      store.remove(id);
      return;
    }
    if (token.retire) return;
    const controller = new AbortController();
    const current = () =>
      route.current === token && !controller.signal.aborted && canAct();
    const retire = () => controller.abort();
    token.retire = retire;
    const stopRoute = ownership.subscribe(() => {
      if (!current()) retire();
    });
    const stopPhase = subscribeToAppStateChanges(next => {
      if (next !== 'active') retire();
    });
    const settle = () => {
      stopRoute();
      stopPhase.remove();
      if (token.retire === retire) token.retire = undefined;
      retire();
    };
    try {
      if (!current()) {
        settle();
        return;
      }
      Promise.resolve(
        store.remove(id, { id, signal: controller.signal, isCurrent: current }),
      ).then(settle, settle);
    } catch {
      settle();
    }
  };
  return (
    <ConversationHistoryContent
      {...savedActions}
      store={store}
      canAct={canAct}
      onDeleteOwnedSession={onDeleteOwnedSession}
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
        token.retire?.();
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
