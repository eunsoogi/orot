import { useCallback, useEffect, useRef, useState } from 'react';
import {
  overviewLoadingTiming,
  useOverviewLoadingDisplay,
  type OverviewLoadingDisplay,
} from './useOverviewLoadingDisplay';
import type { HeartPanelState } from './overviewHeartReading';

type PendingReread = {
  /** When the re-read was requested, for the shared time-out. */
  readonly since: number;
  /** Whether the producer has shown the new read yet. */
  shown: boolean;
};

/**
 * The metrics section's one explicit re-read, shared by its failure and
 * time-out actions. While a re-read is running, further taps on any of those
 * actions do nothing, so one tap burst starts one read. The action works
 * again once that read settles or fails, and at the latest after the shared
 * time-out, whatever state the producer is in, so a stuck refresh or a read
 * that never showed can always be re-read.
 */
export function useOverviewReread(
  state: HeartPanelState,
  retry: () => void,
): {
  readonly attempt: number;
  readonly loadingDisplay: OverviewLoadingDisplay;
  /** Returns whether this tap started a re-read. */
  readonly reread: () => boolean;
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
  const pending = useRef<PendingReread | undefined>(undefined);
  useEffect(() => {
    const current = pending.current;
    if (!current) return;
    if (reading) current.shown = true;
    else if (current.shown) pending.current = undefined;
  }, [reading, attempt]);
  const reread = useCallback(() => {
    const current = pending.current;
    if (current && Date.now() - current.since < overviewLoadingTiming.timeout) {
      return false;
    }
    pending.current = { since: Date.now(), shown: false };
    setAttempt(value => value + 1);
    retry();
    return true;
  }, [retry]);
  return { attempt, loadingDisplay, reread };
}
