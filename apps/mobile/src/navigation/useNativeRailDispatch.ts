import { useContext, useId, useLayoutEffect, useRef, useState } from 'react';
import type { NavigationGlassActionEventHandler } from './NavigationGlassSurface';
import { NavigationWindowActionAttachment } from './NavigationWindowActionAttachment';

/** UIKit proves the actual attached control. This opaque JS surface lease
 * rejects events delivered to a replacement without depending on hinge data. */
export function useNativeRailDispatch(
  handler: NavigationGlassActionEventHandler | undefined,
  measured: boolean,
  presentationRevision?: string,
) {
  const id = useId();
  const { epoch, isCurrent, retainedRailActivation } = useContext(
    NavigationWindowActionAttachment,
  );
  const wasMeasured = useRef(measured);
  const [presentationEpoch, setPresentationEpoch] = useState(0);
  const actionOwner = measured
    ? `${id}:${epoch}:${presentationEpoch}${retainedRailActivation ? ':' + retainedRailActivation.revision : ''}${presentationRevision ? ':' + presentationRevision : ''}`
    : undefined;
  const committed = useRef<{
    actionOwner?: string;
    canDispatch: () => boolean;
    handler?: NavigationGlassActionEventHandler;
  } | null>(null);
  useLayoutEffect(() => {
    // A compact presentation retires its former rail even when the keyed
    // surface stays mounted in this same window. Reflow on a rail does not.
    if (wasMeasured.current && !measured)
      setPresentationEpoch(value => value + 1);
    wasMeasured.current = measured;
    const owner = {
      actionOwner,
      handler,
      canDispatch: () => isCurrent(epoch),
    };
    committed.current = owner;
    return () => {
      if (committed.current === owner) committed.current = null;
    };
  }, [actionOwner, epoch, handler, isCurrent, measured]);
  const dispatch: NavigationGlassActionEventHandler = event => {
    const owner = committed.current;
    if (
      owner &&
      isCurrent(epoch) &&
      owner.actionOwner === event.nativeEvent.railActionOwner &&
      owner.canDispatch()
    )
      owner.handler?.(event);
  };
  return { actionOwner, dispatch: handler ? dispatch : undefined };
}
