import type { ContinuousConversationStore } from './conversationSelectionReady';

/** Preserve the initiating active conversation across all report lease waits.
 * Exactly the router's own synchronous authorized activation may adopt a
 * different local row; an intervening selection cannot resurrect the lease. */
export function reportConversationNavigation(
  store: ContinuousConversationStore,
  controller: AbortController,
) {
  const firstId = store.getSnapshot().activeId;
  const firstEpoch = store.selectionEpoch?.(firstId);
  let target: number | undefined;
  const current = () => {
    if (controller.signal.aborted) return false;
    const id = store.getSnapshot().activeId;
    const epoch = store.selectionEpoch?.(id);
    return (
      (id === firstId && epoch === firstEpoch) ||
      (id === target &&
        epoch === (firstEpoch === undefined ? undefined : firstEpoch + 1))
    );
  };
  const close = store.subscribe?.(() => {
    if (!current()) controller.abort();
  });
  return {
    current,
    adopt(id: number) {
      if (!current()) throw Error('Report conversation selection retired.');
      target = id;
    },
    finish(
      stillLatest: boolean,
      update: (id: number, change: { modelSelectionPending: false }) => void,
    ) {
      close?.();
      if (
        stillLatest &&
        !current() &&
        store.getSnapshot().sessions.some(item => item.id === firstId)
      )
        update(firstId, { modelSelectionPending: false });
    },
  };
}
