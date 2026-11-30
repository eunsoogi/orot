import { useCallback, useReducer, useRef } from 'react';
import { useOverviewSummaryUnlock } from './useOverviewSummaryUnlock';

/** A confirmed initial denial can request one new owner after a native unlock.
 * This is not continuity for a published body, lock during a read, or SQL failure. */
export function useColdPossibilityUnlock(
  admitted: boolean,
  isCurrent: () => boolean,
) {
  const denied = useRef(false);
  const [unlockVersion, wake] = useReducer((value: number) => value + 1, 0);
  const onUnlock = useCallback(() => {
    if (!denied.current) return;
    denied.current = false;
    wake();
  }, []);
  useOverviewSummaryUnlock(admitted, isCurrent, onUnlock);
  return { denied, unlockVersion };
}
