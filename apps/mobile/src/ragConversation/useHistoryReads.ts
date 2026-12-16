import { useCallback, useEffect, useRef, useState } from 'react';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import type { ConversationSessions } from './conversationSessions';
import { isProtectedReadRefusal } from './historyReadRefusal';

/** History's first-page and next-page reads, each with its own failure state
 * so neither hides or clears the other. Rows already shown stay as they are:
 * a failure never removes them. A read refused because protected data is
 * unavailable is not reported; it is kept and read again when protected data
 * returns, even if the list stays at its end. A real storage failure is
 * reported until the same kind of read succeeds. The app phase never changes
 * what is shown; a return to the foreground only wakes a kept read. */
export function useHistoryReads(store: ConversationSessions) {
  const [attempt, setAttempt] = useState(0);
  const [firstFailed, setFirstFailed] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const kept = useRef({ first: false, more: false });
  const mounted = useRef(true);
  const settle = useCallback(
    (
      read: Promise<unknown>,
      key: 'first' | 'more',
      setFailed: (failed: boolean) => void,
      current: () => boolean,
    ) =>
      read.then(
        () => {
          if (current()) setFailed(false);
        },
        async error => {
          // Keep the read either way; a later wake or retry repeats it once.
          kept.current[key] = true;
          const refused = await isProtectedReadRefusal(error);
          if (!refused && current()) setFailed(true);
        },
      ),
    [],
  );
  useEffect(() => {
    let current = true;
    kept.current.first = false;
    settle(store.loadHistory(), 'first', setFirstFailed, () => current);
    return () => {
      current = false;
    };
  }, [store, attempt, settle]);
  const loadNextPage = useCallback(() => {
    if (!store.historyHasMore?.() || !store.loadMoreHistory) return;
    kept.current.more = false;
    // The loader keeps its cursor on failure and drops rows already listed,
    // so a repeated read neither skips nor duplicates a page.
    settle(
      store.loadMoreHistory(),
      'more',
      setMoreFailed,
      () => mounted.current,
    );
  }, [store, settle]);
  useEffect(() => {
    mounted.current = true;
    const wake = () => {
      if (kept.current.first) {
        kept.current.first = false;
        setAttempt(value => value + 1);
      }
      if (kept.current.more) loadNextPage();
    };
    const stop = createNativeProtectedDataWitness()?.subscribeToLoss(
      () => {},
      wake,
    );
    // Without the native witness, a return to the foreground is the wake.
    const subscription = subscribeToAppStateChanges(state => {
      if (state === 'active') wake();
    });
    return () => {
      mounted.current = false;
      stop?.();
      subscription?.remove();
    };
  }, [loadNextPage]);
  return {
    restoreFailed: firstFailed || moreFailed,
    loadNextPage,
    /** Retry the failed first page, else the failed next page. */
    retry: () => {
      if (firstFailed) setAttempt(value => value + 1);
      else loadNextPage();
    },
  };
}
