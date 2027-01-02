import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import { subscribeConversationVisibility } from '../storage/conversationVisibilityEvents';
import { reconcileStoredConversationPhotos } from './conversationStoredPhotos';
import { createConversationSessions } from './conversationSessions';
import type { ConversationSessions } from './conversationSessions';
import {
  subscribeLocalDataClear,
  subscribeConversationSourceDeletion,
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
    let revision = 0;
    let pending = false;
    let needsRetry = false;
    let resumedWhilePending = false;
    const reconcile = () => {
      const started = ++revision;
      pending = true;
      needsRetry = false;
      resumedWhilePending = false;
      const recordResult = (finished: boolean) => {
        if (started !== revision) return;
        pending = false;
        needsRetry = !finished;
        if (needsRetry && resumedWhilePending) reconcile();
      };
      reconcileStoredConversationPhotos().then(recordResult, () =>
        recordResult(false),
      );
    };
    const reconcileAfterStorageChange = () => {
      reconcile();
      retryConfirmedPhotoCleanup?.().catch(() => {});
    };
    reconcileAfterStorageChange();
    const clear = subscribeLocalDataClear(() => {
      store.invalidateAll();
      reconcileAfterStorageChange();
    });
    const visibility = subscribeConversationVisibility(
      reconcileAfterStorageChange,
    );
    const foreground = subscribeToAppStateChanges(phase => {
      // A successful inventory is invalidated by a storage change, not by
      // showing the app again. Retry work that native protection interrupted.
      if (phase !== 'active') return;
      // Resume finalized deletion work independently of the presentation inventory.
      retryConfirmedPhotoCleanup?.().catch(() => {});
      if (needsRetry) reconcile();
      else if (pending) resumedWhilePending = true;
    });
    return () => {
      revision++;
      clear();
      visibility();
      foreground.remove();
    };
  }, [store, retryConfirmedPhotoCleanup]);
  useEffect(
    () => subscribeConversationSourceDeletion(store.refreshAfterSourceDeletion),
    [store],
  );
  useEffect(() => () => store.dispose(), [store]);
  return (
    <RootVisibilityContext.Provider value={subscribeRootConversationVisibility}>
      <Context.Provider value={store}>{children}</Context.Provider>
    </RootVisibilityContext.Provider>
  );
}
/** For a drawing that only reads: no store of its own when none is provided. */
export const useOptionalConversationSessions = () => useContext(Context);

export function useConversationSessions() {
  const retained = useContext(Context);
  const [local] = useState(createConversationSessions);
  useEffect(() => subscribeLocalDataClear(local.invalidateAll), [local]);
  useEffect(
    () => subscribeConversationSourceDeletion(local.refreshAfterSourceDeletion),
    [local],
  );
  useEffect(() => () => local.dispose(), [local]);
  return retained ?? local;
}
