import { useId, useLayoutEffect, useRef } from 'react';
import type { NavigationGlassActionEventHandler } from './NavigationGlassSurface';

/** UIKit proves the actual attached control. This opaque JS surface lease
 * rejects events delivered to a replacement without depending on hinge data. */
export function useNativeRailDispatch(
  handler: NavigationGlassActionEventHandler | undefined,
  measured: boolean,
) {
  const id = useId();
  const actionOwner = measured ? id : undefined;
  const committed = useRef<{
    actionOwner?: string;
    handler?: NavigationGlassActionEventHandler;
  } | null>(null);
  useLayoutEffect(() => {
    const owner = { actionOwner, handler };
    committed.current = owner;
    return () => {
      if (committed.current === owner) committed.current = null;
    };
  }, [actionOwner, handler]);
  const dispatch: NavigationGlassActionEventHandler = event => {
    const owner = committed.current;
    if (owner && owner.actionOwner === event.nativeEvent.railActionOwner)
      owner.handler?.(event);
  };
  return { actionOwner, dispatch: handler ? dispatch : undefined };
}
