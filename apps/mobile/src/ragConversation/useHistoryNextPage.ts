import { useCallback, useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import type { ConversationSessions } from './conversationSessions';

/** Read History's next page without letting the app leaving, locking or
 * returning change rows already shown. A read refused while the app is away
 * (protected data unavailable) is not reported; it repeats once the app is
 * active again. A real failure is reported, and any later successful page
 * read clears the report. */
// Only a known away state defers; an unknown startup state reads as before.
const isAway = (state: string | null | undefined) =>
  state === 'background' || state === 'inactive';

export function useHistoryNextPage(
  store: ConversationSessions,
  setLoadFailed: (failed: boolean) => void,
) {
  const retry = useRef(false);
  const mounted = useRef(true);
  const load = useCallback(() => {
    if (!store.historyHasMore?.() || !store.loadMoreHistory) return;
    if (isAway(AppState.currentState)) {
      retry.current = true;
      return;
    }
    let away = false;
    const watch = subscribeToAppStateChanges(state => {
      if (isAway(state)) away = true;
    });
    store
      .loadMoreHistory()
      .then(
        () => {
          if (mounted.current) setLoadFailed(false);
        },
        () => {
          if (away || isAway(AppState.currentState)) retry.current = true;
          else if (mounted.current) setLoadFailed(true);
        },
      )
      .finally(() => watch?.remove());
  }, [store, setLoadFailed]);
  useEffect(() => {
    mounted.current = true;
    const subscription = subscribeToAppStateChanges(state => {
      if (state !== 'active' || !retry.current) return;
      retry.current = false;
      load();
    });
    return () => {
      mounted.current = false;
      subscription?.remove();
    };
  }, [load]);
  return load;
}
