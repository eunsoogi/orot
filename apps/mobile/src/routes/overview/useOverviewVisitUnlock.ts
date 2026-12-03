import { useEffect, type RefObject } from 'react';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';

export function useOverviewVisitUnlock(
  active: boolean,
  canAccess: () => boolean,
  invalidate: () => void,
  settled: RefObject<boolean>,
) {
  useEffect(() => {
    if (!active) return;
    try {
      return conversationExecutionNative()?.subscribe(event => {
        // A duplicate availability notification is not a source mutation.
        if (
          event.kind === 'protectedData' &&
          event.available &&
          !settled.current &&
          canAccess()
        )
          invalidate();
      });
    } catch {
      // A positive native witness is still required.
    }
  }, [active, canAccess, invalidate, settled]);
}
