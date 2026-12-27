import { useEffect, useRef } from 'react';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { supportsReportModelLookup } from '../../providers/apiKey/reportApiKeySelection';

/** At a Glance prepares cold report metadata once per saved selection owner
 * while visible. Only an explicit action may request report generation. */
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
    let checkingOwner: (() => boolean) | undefined;
    let attemptedOwner: (() => boolean) | undefined;
    const currentCandidate = () => {
      if (lifetime.signal.aborted || !live.current()) return;
      const snapshot = store.getSnapshot();
      const selected = snapshot.sessions.find(
        item => item.id === snapshot.activeId,
      );
      if (
        !selected?.modelSelectionFailed ||
        selected.modelSelectionPending ||
        selected.busy ||
        selected.preparingSend ||
        selected.quarantined ||
        selected.restoring ||
        selected.restoreFailed ||
        selected.leaseRefreshRequired
      )
        return;
      return selected;
    };
    const recover = () => {
      if (attemptedOwner?.() || checkingOwner?.()) return;
      const selected = currentCandidate();
      if (!selected) return;
      const navigation = store.selectionEpoch(selected.id);
      if (navigation === undefined) return;
      const witness = providerSelectionStore.liveWitness();
      // A write in progress owns no readable selection and consumes no attempt.
      if (!witness) return;
      checkingOwner = witness;
      const finishRead = () => {
        if (checkingOwner === witness) checkingOwner = undefined;
        return !lifetime.signal.aborted && witness();
      };
      providerSelectionStore
        .load()
        .then(
          choice => {
            if (!finishRead()) return;
            if (
              !supportsReportModelLookup(choice?.providerId) ||
              store.selectionEpoch(selected.id) !== navigation
            ) {
              // A disconnected provider or retired navigation cannot recover implicitly.
              attemptedOwner = witness;
              return;
            }
            // Finishing a temporary action does not require another Settings edit.
            // A future stock session notification can retry; no timer or remote retry.
            if (currentCandidate()?.id !== selected.id) return;
            attemptedOwner = witness;
            return store.recoverReportSelection(selected.id, lifetime.signal);
          },
          () => {
            if (finishRead()) attemptedOwner = witness;
          },
        )
        .catch(() => {});
    };
    const stop = store.subscribe(recover);
    // Retry only once the saved write can be witnessed, not on its invalidation.
    const stopOwner = providerSelectionStore.subscribeChanges(
      () => {},
      recover,
    );
    recover();
    return () => {
      stop();
      stopOwner();
      lifetime.abort();
    };
  }, [store, visible]);
}
