import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import { useCallback, useRef, useState } from 'react';

/** Only the currently rendered, exact Settings intent can start one write. */
export function useDailyMemoryActionIntent() {
  const current = useRef<object | undefined>(undefined);
  const [intent, setIntent] = useState<object>();
  const publishAction = useCallback((allowed: boolean) => {
    const next = allowed ? {} : undefined;
    current.current = next;
    setIntent(next);
  }, []);
  const consumeAction = useCallback((candidate: object | undefined) => {
    if (!candidate || current.current !== candidate) return false;
    current.current = undefined;
    return true;
  }, []);
  return { intent, publishAction, consumeAction };
}

/** Loss only: native protection changes must never trigger an ordinary read. */
export function observeDailyMemoryActionProtectionLoss(retire: () => void) {
  try {
    return createNativeProtectedDataWitness()?.subscribeToLoss(retire, false);
  } catch {
    // An unavailable observation cannot grant a new intent.
    return undefined;
  }
}

/** A native denial retires the original writer; an ordinary write error does not. */
export function guardDailyMemoryWriteProof(
  confirm: () => Promise<boolean>,
  current: () => boolean,
  retire: () => void,
) {
  return async () => {
    const verified = await confirm();
    if (!current()) return false;
    if (!verified) retire();
    return verified;
  };
}
