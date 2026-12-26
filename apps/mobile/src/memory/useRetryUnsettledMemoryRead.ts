import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type RefObject,
} from 'react';
import {
  displayReadInterrupted,
  displayReadLocked,
  onDisplayReadable,
} from '../storage/unreadDisplay';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';

/** Retry only a mounted read that lost admission, met a lock or failed. A
 * still-pending read and a settled display both survive ordinary return
 * without another read. */
export function useRetryUnsettledMemoryRead(
  blocked: boolean,
  settled: RefObject<boolean>,
  isReadCurrent?: () => boolean,
  ownership?: NavigationRouteOwnership,
) {
  const deferred = useRef(false);
  const [attempt, setAttempt] = useState(0);
  /** Starts what the detail shows and returns its cleanup. Only a read that
   * finished settles the detail, also when it found nothing. A lock leaves it
   * loading, and `failed` is for every other failure. */
  const read = useCallback(
    <T>(
      load: (current: () => boolean) => Promise<T>,
      show: (value: T) => void,
      failed: () => void,
    ) => {
      settled.current = false;
      deferred.current = false;
      let mounted = true;
      let retired = false;
      const current = () => {
        if (!mounted || retired) return false;
        if (isReadCurrent?.() !== false) return true;
        retired = true;
        deferred.current = true;
        return false;
      };
      const run = async () => {
        if (!current()) return;
        const waits = await displayReadLocked();
        if (!current()) return;
        if (waits) {
          deferred.current = true;
          return;
        }
        let value: T;
        try {
          value = await load(current);
        } catch {
          const interrupted = await displayReadInterrupted();
          if (!current()) return;
          deferred.current = true;
          if (!interrupted) failed();
          return;
        }
        if (!current()) return;
        settled.current = true;
        show(value);
      };
      run();
      return () => {
        mounted = false;
      };
    },
    [isReadCurrent, settled],
  );
  const resume = useEffectEvent(() => {
    if (
      !blocked &&
      !settled.current &&
      deferred.current &&
      isReadCurrent?.() !== false
    ) {
      deferred.current = false;
      setAttempt(previous => previous + 1);
    }
  });
  useEffect(() => {
    const stop = onDisplayReadable(() => resume());
    const leave = ownership?.subscribe(() => resume());
    resume();
    return () => {
      leave?.();
      stop();
    };
  }, [ownership]);
  useEffect(() => {
    resume();
  }, [blocked]);
  return { attempt, read };
}
