import { useLayoutEffect, useMemo, useRef } from 'react';
import type { NavigationGlassActionEventHandler } from './NavigationGlassSurface';
import { isInertRail } from './useRetainedAttachedRail';

/** An event was accepted by UIKit under one receipt. The JavaScript owner may
 * have changed before delivery, so a committed handler must still match. */
export function useNativeRailDispatch(
  handler: NavigationGlassActionEventHandler | undefined,
  authority: string | undefined,
): NavigationGlassActionEventHandler | undefined {
  const owner = useMemo(() => ({ authority, handler }), [authority, handler]);
  const committed = useRef<typeof owner | null>(null);
  useLayoutEffect(() => {
    committed.current = owner;
    return () => {
      committed.current = null;
    };
  }, [owner]);

  if (!handler) return;
  return event => {
    if (
      committed.current === owner &&
      !isInertRail(authority) &&
      event.nativeEvent.railAuthority === authority
    )
      handler(event);
  };
}
