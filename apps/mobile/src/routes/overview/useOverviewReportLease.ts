import { useLayoutEffect, useRef } from 'react';
import { overviewModelRecheck } from './overviewModelRecheck';
import { holdsCreatePress } from './useHeldCreatePress';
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
  // Before paint, so a failure that is checked again never shows as a reason.
  useLayoutEffect(() => {
    if (!visible || !store.supportsOwnedReportLease) return;
    const lifetime = new AbortController();
    let checkingOwner: (() => boolean) | undefined;
    let attemptedOwner: (() => boolean) | undefined;
    const recheck = overviewModelRecheck(store);
    // A failure that was there before this display stays a known reason,
    // unless a press already waits for the answer.
    let undecided = holdsCreatePress(store);
    let recovering = false;
    const decided = () => {
      undecided = false;
      if (!lifetime.signal.aborted) recheck.set(false);
    };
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
      if (checkingOwner?.()) return;
      const snapshot = store.getSnapshot();
      if (
        snapshot.sessions.find(item => item.id === snapshot.activeId)
          ?.modelSelectionPending
      )
        undecided = true;
      const attempted = attemptedOwner?.();
      const selected = attempted ? undefined : currentCandidate();
      recheck.set(Boolean(undecided && (selected || recovering)));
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
          async choice => {
            if (!finishRead()) return;
            if (
              !supportsReportModelLookup(choice?.providerId) ||
              store.selectionEpoch(selected.id) !== navigation
            ) {
              // A disconnected provider or retired navigation cannot recover implicitly.
              attemptedOwner = witness;
              return decided();
            }
            // Finishing a temporary action does not require another Settings edit.
            // A future stock session notification can retry; no timer or remote retry.
            if (currentCandidate()?.id !== selected.id) return decided();
            attemptedOwner = witness;
            recovering = true;
            await store
              .recoverReportSelection(selected.id, lifetime.signal)
              .finally(() => {
                recovering = false;
                // A choice saved in the meantime is checked on its own.
                if (witness()) decided();
              });
          },
          () => {
            if (!finishRead()) return;
            attemptedOwner = witness;
            decided();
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
      recheck.set(false);
    };
  }, [store, visible]);
}
