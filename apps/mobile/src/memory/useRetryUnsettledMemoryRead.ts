import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';

/** Retry only a mounted read that actually lost admission. A still-pending
 * read and a settled display both survive ordinary return without another read. */
export function useRetryUnsettledMemoryRead(
  blocked: boolean,
  settled: RefObject<boolean>,
  isReadCurrent?: () => boolean,
  ownership?: NavigationRouteOwnership,
) {
  const deferred = useRef(false);
  const [attempt, setAttempt] = useState(0);
  const begin = useCallback(() => {
    settled.current = false;
    deferred.current = false;
    let retired = false;
    return () => {
      if (retired) return false;
      if (isReadCurrent?.() === false) {
        retired = true;
        deferred.current = true;
        return false;
      }
      return true;
    };
  }, [isReadCurrent, settled]);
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
    const phase = subscribeToAppStateChanges(next => {
      if (next === 'active') resume();
    });
    const leave = ownership?.subscribe(() => resume());
    resume();
    return () => {
      leave?.();
      phase.remove();
    };
  }, [ownership]);
  useEffect(() => {
    resume();
  }, [blocked]);
  return { attempt, begin };
}
