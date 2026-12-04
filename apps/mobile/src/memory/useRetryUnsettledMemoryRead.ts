import { useEffect, useRef, useState, type RefObject } from 'react';

/** A settled reader stays mounted. Only a read that lost access needs another attempt. */
export function useRetryUnsettledMemoryRead(
  blocked: boolean,
  settled: RefObject<boolean>,
) {
  const wasBlocked = useRef(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (wasBlocked.current && !blocked && !settled.current)
      setAttempt(previous => previous + 1);
    wasBlocked.current = blocked;
  }, [blocked, settled]);
  return attempt;
}
