import { useRef, useState } from 'react';
import {
  refreshRecentPages,
  type RecentPageRefresh,
} from './recentPageRefresh';

/** Explicit gestures reset depth only when all currently owned streams settle. */
export function useRecordsRecentRefresh(
  streams: readonly {
    prepareRefresh: (epoch: RecentPageRefresh) => Promise<boolean>;
  }[],
  isCurrent: () => boolean,
  resetDepth: () => void,
) {
  const refreshInFlight = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  const retryRefresh = useRef(false);
  async function refresh(acceptGesture?: () => void) {
    if (refreshInFlight.current || !isCurrent()) return;
    refreshInFlight.current = true;
    setRefreshing(true);
    retryRefresh.current = false;
    acceptGesture?.();
    try {
      await refreshRecentPages(
        streams.map(stream => stream.prepareRefresh),
        resetDepth,
        () => {
          retryRefresh.current = true;
        },
      );
    } finally {
      refreshInFlight.current = false;
      setRefreshing(false);
    }
  }
  return { refresh, refreshInFlight, refreshing, retryRefresh };
}
