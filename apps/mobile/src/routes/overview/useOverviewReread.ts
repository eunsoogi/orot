import { useCallback, useEffect, useRef, useState } from 'react';
import {
  useOverviewLoadingDisplay,
  type OverviewLoadingDisplay,
} from './useOverviewLoadingDisplay';
import type { HeartPanelState } from './overviewHeartReading';

/**
 * The metrics section's one explicit re-read, shared by its failure and
 * time-out actions. While a re-read is running, further taps on any of those
 * actions do nothing, so one tap burst starts one read. Once that read
 * settles, fails or times out again, the action works again.
 */
export function useOverviewReread(
  state: HeartPanelState,
  retry: () => void,
): {
  readonly attempt: number;
  readonly loadingDisplay: OverviewLoadingDisplay;
  readonly reread: () => void;
} {
  // An explicit re-read restarts the shared timing for the section, its
  // cards and Recent Changes; the read itself belongs to the producer.
  const [attempt, setAttempt] = useState(0);
  const loadingDisplay = useOverviewLoadingDisplay(
    state === 'loading',
    attempt,
  );
  // A read past the time-out is presented as failed, so it offers the action.
  const reading =
    (state === 'loading' || state === 'refreshing') &&
    loadingDisplay !== 'timed-out';
  // 'requested' until the producer shows the new read, then 'reading' until
  // that read leaves the reading presentation.
  const pending = useRef<'requested' | 'reading' | undefined>(undefined);
  useEffect(() => {
    if (reading) {
      if (pending.current) pending.current = 'reading';
    } else if (pending.current === 'reading') {
      pending.current = undefined;
    }
  }, [reading, attempt]);
  const reread = useCallback(() => {
    if (pending.current) return;
    pending.current = 'requested';
    setAttempt(value => value + 1);
    retry();
  }, [retry]);
  return { attempt, loadingDisplay, reread };
}
