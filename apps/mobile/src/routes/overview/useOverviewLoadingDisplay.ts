import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { StartupSceneCovered } from '../../appEntry/AppRuntimeActivation';

/** Shared timing for every At a Glance widget's saved-artifact read, in
 * milliseconds. A local read normally ends before `delay`, so it never shows
 * a loading line; a shown line stays at least `minimum` so it does not
 * flicker; a read still open after `timeout` is presented as a failed read
 * so a stuck read can never leave "loading" on screen forever. */
export const overviewLoadingTiming = {
  delay: 300,
  minimum: 500,
  timeout: 10_000,
} as const;

export type OverviewLoadingDisplay =
  /** Loading, but not long enough to show it: keep the line's space only. */
  | 'reserved'
  | 'loading'
  /** The read outlived `timeout`; present it as a failed read. */
  | 'timed-out'
  /** Show the owner's actual state. */
  | 'settled';

/** Presentation only: this never changes the owner's read state or its
 * startup receipt. `attempt` restarts the timing for an explicit re-read.
 * A line that only the startup splash covered was never seen, so it has no
 * minimum: the settled value must already be there when the splash hides. */
export function useOverviewLoadingDisplay(
  loading: boolean,
  attempt = 0,
): OverviewLoadingDisplay {
  const [visible, setVisible] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const shownAt = useRef(0);
  const covered = useContext(StartupSceneCovered);
  if (covered && visible && !loading) setVisible(false);
  // The commit that draws the value must also stop these timers. A passive
  // cleanup runs later, so a delay that ends in between would cover the value
  // on screen with the loading line for its whole minimum.
  useLayoutEffect(() => {
    setTimedOut(false);
    if (!loading) return;
    const show = setTimeout(() => {
      shownAt.current = Date.now();
      setVisible(true);
    }, overviewLoadingTiming.delay);
    const expire = setTimeout(
      () => setTimedOut(true),
      overviewLoadingTiming.timeout,
    );
    return () => {
      clearTimeout(show);
      clearTimeout(expire);
    };
  }, [loading, attempt]);
  useEffect(() => {
    // A read still open when the splash hides is seen from that moment.
    if (!covered) shownAt.current = Date.now();
  }, [covered]);
  useEffect(() => {
    if (loading || !visible) return;
    const remaining =
      overviewLoadingTiming.minimum - (Date.now() - shownAt.current);
    if (remaining <= 0) {
      setVisible(false);
      return;
    }
    const hold = setTimeout(() => setVisible(false), remaining);
    return () => clearTimeout(hold);
  }, [loading, visible]);
  if (loading && timedOut) return 'timed-out';
  if (visible) return 'loading';
  return loading ? 'reserved' : 'settled';
}
