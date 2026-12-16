import { useCallback, useEffect, useRef, useState } from 'react';
import type { ConversationSessions } from './conversationSessions';
import { isProtectedReadRefusal } from './historyReadRefusal';

/** Delays before repeating a read refused while protected data is
 * unavailable: one second, doubling to at most thirty. JavaScript timers do
 * not run while iOS suspends the app, so a locked device costs no reads. */
export const historyRefusalRetryMs = { first: 1_000, max: 30_000 };

type ReadKind = 'first' | 'more';

/** History's first-page and next-page reads, each with its own failure state
 * so neither hides or clears the other. Rows already shown stay as they are:
 * a failure never removes them. A read refused because protected data is
 * unavailable (judged from the failure itself, not the app phase) is not
 * reported; it is kept and repeated on a short timer, so it resumes after
 * unlock even when the list stays at its end and no new end-reached event
 * arrives. An end-reached event or the notice's retry also repeats it at
 * once. A real storage failure is reported until the same kind of read
 * succeeds. No app-state or protected-data observer is involved. */
export function useHistoryReads(store: ConversationSessions) {
  const [attempt, setAttempt] = useState(0);
  const [firstFailed, setFirstFailed] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const mounted = useRef(true);
  const timers = useRef<
    Partial<Record<ReadKind, ReturnType<typeof setTimeout>>>
  >({});
  const delays = useRef<Record<ReadKind, number>>({ first: 0, more: 0 });
  const repeatRef = useRef<Record<ReadKind, () => void>>({
    first: () => setAttempt(value => value + 1),
    more: () => {},
  });
  const cancel = (kind: ReadKind) => clearTimeout(timers.current[kind]);
  const settle = useCallback(
    (
      read: Promise<unknown>,
      kind: ReadKind,
      setFailed: (failed: boolean) => void,
      current: () => boolean,
    ) =>
      read.then(
        () => {
          delays.current[kind] = 0;
          if (current()) setFailed(false);
        },
        async error => {
          const refused = await isProtectedReadRefusal(error);
          if (!current()) return;
          if (!refused) {
            delays.current[kind] = 0;
            setFailed(true);
            return;
          }
          // Keep the refused read; the loader's cursor has not moved, so the
          // repeat asks for the same page and listed rows are never added twice.
          const delay = Math.min(
            historyRefusalRetryMs.max,
            delays.current[kind] * 2 || historyRefusalRetryMs.first,
          );
          delays.current[kind] = delay;
          cancel(kind);
          timers.current[kind] = setTimeout(
            () => repeatRef.current[kind](),
            delay,
          );
        },
      ),
    [],
  );
  useEffect(() => {
    let current = true;
    cancel('first');
    settle(store.loadHistory(), 'first', setFirstFailed, () => current);
    return () => {
      current = false;
    };
  }, [store, attempt, settle]);
  const loadNextPage = useCallback(() => {
    if (!store.historyHasMore?.() || !store.loadMoreHistory) return;
    cancel('more');
    settle(
      store.loadMoreHistory(),
      'more',
      setMoreFailed,
      () => mounted.current,
    );
  }, [store, settle]);
  repeatRef.current.more = loadNextPage;
  useEffect(() => {
    mounted.current = true;
    const pending = timers.current;
    return () => {
      mounted.current = false;
      clearTimeout(pending.first);
      clearTimeout(pending.more);
    };
  }, []);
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
