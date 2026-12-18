import { useContext, useId, useLayoutEffect, useRef } from 'react';
import type { NavigationGlassActionEventHandler } from './NavigationGlassSurface';
import { NavigationWindowActionAttachment } from './NavigationWindowActionAttachment';

/** UIKit proves the actual attached control. This opaque JS surface lease
 * rejects events delivered to a replacement without depending on hinge data. */
export function useNativeRailDispatch(
  handler: NavigationGlassActionEventHandler | undefined,
  measured: boolean,
) {
  const id = useId();
  const { epoch, isCurrent } = useContext(NavigationWindowActionAttachment);
  const actionOwner = measured ? `${id}:${epoch}` : undefined;
  const committed = useRef<{
    actionOwner?: string;
    canDispatch: () => boolean;
    handler?: NavigationGlassActionEventHandler;
  } | null>(null);
  useLayoutEffect(() => {
    const owner = {
      actionOwner,
      handler,
      canDispatch: () => !measured || isCurrent(epoch),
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
      owner.actionOwner === event.nativeEvent.railActionOwner &&
      owner.canDispatch()
    )
      owner.handler?.(event);
  };
  return { actionOwner, dispatch: handler ? dispatch : undefined };
}
