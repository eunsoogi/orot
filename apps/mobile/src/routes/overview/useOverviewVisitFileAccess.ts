import { useEffect, useState } from 'react';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';

/** Subscribe before reading the initial OS state so a newer lock notification
 * wins. The subscription ignores scene changes and stays mounted across tabs. */
export function useOverviewVisitFileAccess(invalidate: () => void) {
  const [status, setStatus] = useState<'pending' | 'available' | 'locked'>(
    'pending',
  );
  useEffect(() => {
    let current = true;
    let observedEvent = false;
    let stop: (() => void) | undefined;
    const update = (available: boolean) => {
      if (!available) invalidate();
      setStatus(available ? 'available' : 'locked');
    };
    try {
      const native = conversationExecutionNative();
      if (!native?.bridgeAvailable) {
        setStatus('available');
      } else {
        stop = native.subscribe(event => {
          if (event.kind !== 'protectedData') return;
          observedEvent = true;
          update(event.available);
        });
        native.protectedDataAvailable().then(
          available => {
            if (current && !observedEvent) update(available === true);
          },
          () => {
            if (current && !observedEvent) update(false);
          },
        );
      }
    } catch {
      update(false);
    }
    return () => {
      current = false;
      stop?.();
    };
  }, [invalidate]);
  return status;
}
