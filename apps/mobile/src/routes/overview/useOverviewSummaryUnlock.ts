import { useEffect } from 'react';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';

export function useOverviewSummaryUnlock(
  active: boolean,
  canAccess: () => boolean,
  invalidate: () => void,
) {
  useEffect(() => {
    if (!active) return;
    try {
      return conversationExecutionNative()?.subscribe(event => {
        if (event.kind === 'protectedData' && event.available && canAccess())
          invalidate();
      });
    } catch {
      // A positive native witness is still required.
    }
  }, [active, canAccess, invalidate]);
}
