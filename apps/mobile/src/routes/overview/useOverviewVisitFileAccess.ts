import { useEffect, useState } from 'react';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';

/** Retire local Visit data on OS file-access loss. Ordinary scene events
 * carry no data change and never consult the bridge for approval. */
export function useOverviewVisitFileAccess(invalidate: () => void) {
  const [locked, setLocked] = useState(false);
  useEffect(() => {
    try {
      return conversationExecutionNative()?.subscribe(event => {
        if (event.kind !== 'protectedData') return;
        if (!event.available) invalidate();
        setLocked(!event.available);
      });
    } catch {
      // The repository still reports failures to access its files.
    }
  }, [invalidate]);
  return !locked;
}
