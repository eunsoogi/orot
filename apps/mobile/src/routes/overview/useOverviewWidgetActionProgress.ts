import {
  createContext,
  useContext,
  useLayoutEffect,
  useSyncExternalStore,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { createConversationListeners } from '../../ragConversation/conversationListeners';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import type { OverviewReportKind } from './OverviewReportNavigation';

export type AnalysisProgress = { owner: number; kind: OverviewReportKind };
export const OverviewAnalysisProgress = createContext<
  Dispatch<SetStateAction<AnalysisProgress | undefined>> | undefined
>(undefined);

// A popped route loses its subscription, not the conversation's live operation.
// Keep only an opaque identity, never report content or a persisted busy flag.
function createProgressStore() {
  const active = new Map<number, { kind: OverviewReportKind }>();
  const { subscribe, emit } = createConversationListeners();
  return {
    subscribe,
    read: (owner: number | undefined) =>
      owner === undefined ? undefined : active.get(owner),
    observe(
      owner: number,
      kind: OverviewReportKind,
      operation: Promise<unknown>,
    ) {
      const request = { kind };
      active.set(owner, request);
      const settle = () => {
        if (active.get(owner) !== request) return;
        active.delete(owner);
        emit();
      };
      operation.then(settle, settle);
      emit();
    },
  };
}

const progressStores = new WeakMap<
  ConversationSessions,
  ReturnType<typeof createProgressStore>
>();

export function useOverviewWidgetActionProgress(
  store: ConversationSessions,
  owner: number | undefined,
  kind: OverviewReportKind,
) {
  let progress = progressStores.get(store);
  if (!progress) {
    progress = createProgressStore();
    progressStores.set(store, progress);
  }
  const { read, subscribe, observe } = progress;
  const request = useSyncExternalStore(subscribe, () => read(owner));
  return {
    busy: request?.kind === kind,
    isRunning: () => read(owner) !== undefined,
    observe: (id: number, operation: Promise<unknown>) =>
      observe(id, kind, operation),
  };
}

/** Both widgets read in each route. Only the selected detail can publish to
 * its own profile, even when another report or the dashboard is mounted. */
export function useReportDetailProgress(
  store: ConversationSessions,
  kind: OverviewReportKind,
  active: boolean,
) {
  const owner = useSyncExternalStore(
    store.subscribe,
    () => store.getSnapshot().activeId,
  );
  const { busy } = useOverviewWidgetActionProgress(store, owner, kind);
  const publish = useContext(OverviewAnalysisProgress);
  useLayoutEffect(() => {
    if (!active || !busy || !publish) return;
    const progress = { owner, kind };
    publish(progress);
    return () =>
      publish(current => (current === progress ? undefined : current));
  }, [active, busy, kind, owner, publish]);
}
