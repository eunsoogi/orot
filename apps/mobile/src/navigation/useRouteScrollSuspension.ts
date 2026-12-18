import { useCallback, useRef, type ComponentRef, type RefObject } from 'react';
import type { ScrollView } from 'react-native';
import { createRouteDragScroll } from './createRouteDragScroll';
import type { RouteScrollViewport } from './navigationRouteScrollViewport';

/** Each owner releases only its own pan lock. Imperative scrolling remains available. */
export function useRouteScrollSuspension(
  scrollViewRef: RefObject<ComponentRef<typeof ScrollView> | null>,
  setScrollEnabled: (enabled: boolean) => void,
  readViewport: () => RouteScrollViewport | null,
  mounted: RefObject<boolean>,
) {
  const scrollHolds = useRef(new Set<symbol>());
  const suspendScroll = useCallback(() => {
    const hold = Symbol();
    scrollHolds.current.add(hold);
    scrollViewRef.current
      ?.getNativeScrollRef()
      ?.setNativeProps({ scrollEnabled: false });
    setScrollEnabled(false);
    return () => {
      if (!scrollHolds.current.delete(hold) || scrollHolds.current.size) return;
      scrollViewRef.current
        ?.getNativeScrollRef()
        ?.setNativeProps({ scrollEnabled: true });
      setScrollEnabled(true);
    };
  }, [scrollViewRef, setScrollEnabled]);
  const dragOwner = useRef<object | undefined>(undefined);
  const beginDragScroll = useCallback(() => {
    if (dragOwner.current || !readViewport()) return;
    const owner = {};
    dragOwner.current = owner;
    const resume = suspendScroll();
    return {
      release() {
        if (dragOwner.current !== owner) return;
        dragOwner.current = undefined;
        if (mounted.current) resume();
      },
      edge: createRouteDragScroll(
        () => mounted.current && dragOwner.current === owner,
        readViewport,
        y => scrollViewRef.current?.scrollTo({ x: 0, y, animated: false }),
      ),
    };
  }, [mounted, readViewport, scrollViewRef, suspendScroll]);
  return { suspendScroll, beginDragScroll };
}
