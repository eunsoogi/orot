import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import { AppState } from 'react-native';
import { subscribeConversationVisibility } from '../storage/conversationVisibilityEvents';
import { reconcileStoredConversationPhotos } from './conversationStoredPhotos';
import { createConversationSessions } from './conversationSessions';
import type { ConversationSessions } from './conversationSessions';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import type { ConversationSessionOptions } from './conversationSessionTypes';

export type SubscribeRootConversationVisibility = (
  listener: (visible: boolean) => void,
) => () => void;

const RootVisibilityContext = createContext<
  SubscribeRootConversationVisibility | undefined
>(undefined);

export function useRootConversationVisibilitySubscription() {
  return useContext(RootVisibilityContext);
}

const Context = createContext<ConversationSessions | null>(null);
/** One app lifetime owns conversations; route components only subscribe. */
export function ConversationSessionsProvider({
  children,
  options,
  subscribeRootConversationVisibility,
}: {
  children: ReactNode;
  options?: ConversationSessionOptions;
  subscribeRootConversationVisibility?: SubscribeRootConversationVisibility;
}) {
  // Standalone callers retain memory-only behavior; the app owner supplies durable options.
  const [{ store, retryConfirmedPhotoCleanup }] = useState(() => ({
    store: createConversationSessions(options),
    retryConfirmedPhotoCleanup: options?.retryConfirmedPhotoCleanup,
  }));
  useLayoutEffect(
    () =>
      subscribeRootConversationVisibility?.(store.setRootConversationVisible),
    [store, subscribeRootConversationVisibility],
  );
  useEffect(() => {
    const reconcile = () => {
      reconcileStoredConversationPhotos().catch(() => {});
      retryConfirmedPhotoCleanup?.().catch(() => {});
    };
    reconcile();
    const clear = subscribeLocalDataClear(() => {
      store.invalidateAll();
      reconcile();
    });
    const visibility = subscribeConversationVisibility(reconcile);
    const foreground = AppState.addEventListener('change', phase => {
      if (phase === 'active') reconcile();
    });
    return () => {
      clear();
      visibility();
      foreground.remove();
    };
  }, [store, retryConfirmedPhotoCleanup]);
  useEffect(
    () => subscribeLocalSourceDeletion(store.refreshAfterSourceDeletion),
    [store],
  );
  useEffect(() => () => store.dispose(), [store]);
  return (
    <RootVisibilityContext.Provider value={subscribeRootConversationVisibility}>
      <Context.Provider value={store}>{children}</Context.Provider>
    </RootVisibilityContext.Provider>
  );
}
export function useConversationSessions() {
  const retained = useContext(Context);
  const [local] = useState(createConversationSessions);
  useEffect(() => subscribeLocalDataClear(local.invalidateAll), [local]);
  useEffect(
    () => subscribeLocalSourceDeletion(local.refreshAfterSourceDeletion),
    [local],
  );
  useEffect(() => () => local.dispose(), [local]);
  return retained ?? local;
}
