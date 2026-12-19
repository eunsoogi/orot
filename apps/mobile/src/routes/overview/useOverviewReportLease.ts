import { useEffect, useRef } from 'react';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { supportsReportModelLookup } from '../../providers/apiKey/reportApiKeySelection';

/** At a Glance is the only automatic owner of cold report metadata. Try once
 * for a visible route. The original model retry remains available afterwards. */
export function useOverviewReportLease(
  store: ConversationSessions,
  visible: boolean,
  actionsCurrent: () => boolean,
) {
  const live = useRef(actionsCurrent);
  live.current = actionsCurrent;
  useEffect(() => {
    if (!visible || !store.supportsOwnedReportLease) return;
    const lifetime = new AbortController();
    let attempted = false;
    const recover = () => {
      if (attempted || lifetime.signal.aborted || !live.current()) return;
      const snapshot = store.getSnapshot();
      const selected = snapshot.sessions.find(
        item => item.id === snapshot.activeId,
      );
      if (
        !selected?.modelSelectionFailed ||
        selected.busy ||
        selected.preparingSend ||
        selected.quarantined ||
        selected.restoring ||
        selected.restoreFailed ||
        selected.leaseRefreshRequired
      )
        return;
      const navigation = store.selectionEpoch(selected.id);
      if (navigation === undefined) return;
      attempted = true;
      const witness = providerSelectionStore.liveWitness();
      providerSelectionStore
        .load()
        .then(choice => {
          if (
            supportsReportModelLookup(choice?.providerId) &&
            witness?.() &&
            !lifetime.signal.aborted &&
            live.current() &&
            store.selectionEpoch(selected.id) === navigation
          )
            return store.recoverReportSelection(selected.id, lifetime.signal);
        })
        .catch(() => {});
    };
    const stop = store.subscribe(recover);
    recover();
    return () => {
      stop();
      lifetime.abort();
    };
  }, [store, visible]);
}
