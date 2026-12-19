import { useRef, useState } from 'react';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import {
  refreshRecentPages,
  type RecentPageRefresh,
} from './recentPageRefresh';

type RefreshStream = {
  prepareRefresh(epoch: RecentPageRefresh): Promise<boolean>;
  capturePageGeneration(): () => boolean;
};

/** Explicit gestures reset depth only when all currently owned streams settle. */
export function useRecordsRecentRefresh(
  streams: readonly RefreshStream[],
  isCurrent: () => boolean,
  resetDepth: () => void,
  ownership: NavigationRouteOwnership | undefined,
) {
  const owner = useRef(ownership);
  owner.current = ownership;
  const ownsRefresh = () => owner.current === ownership && isCurrent();
  const refreshInFlight = useRef(false);
  const [, setRefreshing] = useState(false);
  const failure = useRef<{ isCurrent(): boolean } | undefined>(undefined);
  const currentFailure = () =>
    failure.current?.isCurrent() ? failure.current : undefined;
  const renderedFailure = currentFailure();

  async function refresh(acceptGesture?: () => void) {
    if (refreshInFlight.current || !ownsRefresh()) return;
    refreshInFlight.current = true;
    setRefreshing(true);
    failure.current = undefined;
    acceptGesture?.();
    try {
      await refreshRecentPages(
        streams.map(stream => stream.prepareRefresh),
        resetDepth,
        () => {
          if (!ownsRefresh()) return;
          const owners = streams.map(stream => stream.capturePageGeneration());
          failure.current = {
            isCurrent: () =>
              ownsRefresh() && owners.every(current => current()),
          };
        },
      );
    } finally {
      refreshInFlight.current = false;
      setRefreshing(false);
    }
  }
  function handleRefreshRetry() {
    if (!ownsRefresh() || refreshInFlight.current) return true;
    const liveFailure = currentFailure();
    // An earlier Retry cannot turn into a different atomic refresh.
    if (liveFailure && liveFailure === renderedFailure) void refresh();
    return liveFailure !== undefined || renderedFailure !== undefined;
  }
  return { refresh, handleRefreshRetry };
}
