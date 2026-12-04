import { useEffect, useRef, type RefObject } from 'react';
import { subscribeRecentMaterialChanges } from '../storage/agentMemoryVisibilityEvents';

/** A committed memory change re-reads the started list quietly. While another
 * screen covers the list, the commit is held and applied once on return; an
 * unchanged return reads nothing. A failed follow-up read shows the list's
 * real failure state with Retry instead of keeping rows the commit changed. */
export function useSavedMemoryCommitFollow(input: {
  enabled: boolean;
  started: RefObject<boolean>;
  ownsData: () => boolean;
  refreshQuietly: () => void;
}) {
  const { enabled, started, ownsData, refreshQuietly } = input;
  const enabledNow = useRef(enabled);
  enabledNow.current = enabled;
  const pending = useRef(false);
  useEffect(
    () =>
      subscribeRecentMaterialChanges(() => {
        if (!started.current || !ownsData()) return;
        if (enabledNow.current) refreshQuietly();
        else pending.current = true;
      }),
    [started, ownsData, refreshQuietly],
  );
  useEffect(() => {
    if (!enabled || !pending.current) return;
    pending.current = false;
    // A closed list reads afresh on its own; only a started list replays.
    if (started.current && ownsData()) refreshQuietly();
  }, [enabled, started, ownsData, refreshQuietly]);
}
