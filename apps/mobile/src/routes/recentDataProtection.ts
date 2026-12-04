import { useCallback, useEffect, useRef } from 'react';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import type { ConversationExecutionAdapter } from '../ragConversation/conversationExecutionLease';

export async function isProtectedDataReadable(
  protection: ConversationExecutionAdapter,
) {
  try {
    return (await protection.protectedDataAvailable()) === true;
  } catch {
    return false;
  }
}

/** Availability only wakes an outstanding denial. A successful replacement
 * is itself admission, even if it arrives before the native unlock event. */
export function useRecentPageProtection(
  enabled: boolean,
  invalidate: () => void,
  setRefused: () => void,
) {
  const refused = useRef(false);
  const admit = useCallback(() => {
    refused.current = false;
  }, []);
  const refuse = useCallback(() => {
    refused.current = true;
    invalidate();
    setRefused();
  }, [invalidate, setRefused]);
  useEffect(() => {
    if (!enabled) return;
    const protection = conversationExecutionNative();
    if (!protection?.bridgeAvailable) return;
    return protection.subscribe(event => {
      if (event.kind !== 'protectedData') return;
      if (!event.available) refuse();
      else if (refused.current) {
        admit();
        invalidate();
      }
    });
  }, [admit, enabled, invalidate, refuse]);
  return { refuse, admit };
}
