import { useEffect, useState } from 'react';
import { capturePhotoRouteGeneration } from './conversationPhotoRouteGeneration';
import type { OwnedColdPhotoDisplay } from './ownedColdPhotoDisplay';
import {
  openOwnedColdPhotoDisplay,
  ownedColdPhotoNativePort,
} from './ownedColdPhotoNative';

/** Only the primary mounted Conversation route may request a native loan. */
export function useOwnedColdPhotoNativeDisplay(
  sessionId: number,
  enabled: boolean,
) {
  const [owner, setOwner] = useState<OwnedColdPhotoDisplay>();
  useEffect(() => {
    setOwner(undefined);
    if (!enabled) return;
    const route = new AbortController();
    (async () => {
      const port = ownedColdPhotoNativePort();
      const generation = port && capturePhotoRouteGeneration();
      if (!port || !generation) return;
      const loan = await openOwnedColdPhotoDisplay(
        port,
        generation,
        sessionId,
        route.signal,
      );
      if (!route.signal.aborted) setOwner(loan);
    })().catch(() => undefined);
    return () => route.abort();
  }, [enabled, sessionId]);
  return enabled && owner?.sessionId === sessionId ? owner : undefined;
}
