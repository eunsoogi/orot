import type { ComponentRef, ReactNode } from 'react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  RefreshControl,
  ScrollView,
  StyleSheet,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import {
  NavigationRouteRefreshContext,
  useNavigationRouteRefreshHost,
} from './navigationRouteRefresh';
import { useNavigationContentInset } from './useNavigationContentInset';
import { useNavigationEdgeVerticalScroll } from './navigationEdgeScroll';
import {
  readRouteScrollViewport,
  type RouteScrollViewport,
} from './navigationRouteScrollViewport';

interface NavigationRouteScrollPosition {
  readonly preserve: () => void;
  readonly restore: () => void;
  readonly scrollToTop: () => void;
  readonly capture: (
    yieldToNewTouch?: boolean,
  ) => (current: () => boolean, insertionDelta?: number) => void;
  readonly readViewport: () => RouteScrollViewport | null;
  readonly suspendScroll: () => () => void;
  readonly observeViewportScroll: (listener: () => void) => () => void;
}

const NavigationRouteScrollPositionContext =
  createContext<NavigationRouteScrollPosition | null>(null);

/** Returns scroll preservation for content that temporarily replaces a long route list. */
export function useNavigationRouteScrollPosition() {
  return useContext(NavigationRouteScrollPositionContext);
}

/** Gives a live descendant gesture a temporary lock on this route's scroll host. */
export function useNavigationRouteScrollSuspension() {
  return useNavigationRouteScrollPosition()?.suspendScroll;
}

/** Lets route content fill its viewport and scroll behind the shared glass actions. */
export function NavigationRouteScrollView({
  children,
  pullToRefresh = false,
  testID = 'navigation-route-scroll',
  ownedBottomGap,
}: {
  readonly children: ReactNode;
  readonly pullToRefresh?: boolean;
  readonly testID?: string;
  /** Only for routes whose own measured dock fully reserves the bottom edge. */
  readonly ownedBottomGap?: number;
}) {
  const refresh = useNavigationRouteRefreshHost();
  const navigationInset = useNavigationContentInset();
  const edge = useNavigationEdgeVerticalScroll({
    trailingPadding: navigationInset.paddingRight,
  });
  const scrollViewRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const [scrollEnabled, setScrollEnabled] = useState(true);
  const scrollHolds = useRef(new Set<symbol>());
  const suspendScroll = useCallback(() => {
    const hold = Symbol();
    scrollHolds.current.add(hold);
    // Block native pan at grant, rather than waiting for React to commit.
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
  }, []);
  const viewportListeners = useRef(new Set<() => void>());
  const observeViewportScroll = useCallback((listener: () => void) => {
    viewportListeners.current.add(listener);
    return () => {
      viewportListeners.current.delete(listener);
    };
  }, []);
  const updateViewport = useCallback(() => {
    viewportListeners.current.forEach(listener => listener());
  }, []);
  const currentOffset = useRef(0);
  const touchRevision = useRef(0);
  const noteTouch = useCallback(() => {
    touchRevision.current++;
  }, []);
  const preservedOffset = useRef<number | null>(null);
  const restoreFrame = useRef<number | null>(null);
  const capturedFrames = useRef(new Set<number>());
  const mounted = useRef(true);
  const preserve = useCallback(() => {
    preservedOffset.current = currentOffset.current;
  }, []);
  const restore = useCallback(() => {
    const offset = preservedOffset.current;
    if (!mounted.current || offset === null) return;
    if (restoreFrame.current !== null)
      cancelAnimationFrame(restoreFrame.current);
    restoreFrame.current = requestAnimationFrame(() => {
      restoreFrame.current = null;
      // Wait for the restored list to commit before scrolling so its full range exists.
      scrollViewRef.current?.scrollTo({ x: 0, y: offset, animated: false });
      currentOffset.current = offset;
      preservedOffset.current = null;
    });
  }, []);
  const scrollToTop = useCallback(() => {
    scrollViewRef.current?.scrollTo({ x: 0, y: 0, animated: false });
  }, []);
  const capture = useCallback((yieldToNewTouch = false) => {
    const offset = currentOffset.current;
    const revision = touchRevision.current;
    return (current: () => boolean, insertionDelta?: number) => {
      if (!mounted.current) return;
      const frame = requestAnimationFrame(() => {
        capturedFrames.current.delete(frame);
        // Programmatic clamping may move the viewport while its content is hidden,
        // but a new touch or drag wins over an old presentation offset.
        if (
          !current() ||
          (yieldToNewTouch && revision !== touchRevision.current) ||
          (insertionDelta !== undefined &&
            Math.abs(currentOffset.current - offset) > 1)
        )
          return;
        const target =
          insertionDelta === undefined
            ? offset
            : Math.max(0, offset + insertionDelta);
        scrollViewRef.current?.scrollTo({ x: 0, y: target, animated: false });
        currentOffset.current = target;
      });
      capturedFrames.current.add(frame);
    };
  }, []);
  const readViewport = useCallback(
    () =>
      mounted.current
        ? readRouteScrollViewport(scrollViewRef.current, currentOffset.current)
        : null,
    [],
  );
  const position = useMemo(
    () => ({
      preserve,
      restore,
      scrollToTop,
      capture,
      readViewport,
      suspendScroll,
      observeViewportScroll,
    }),
    [
      preserve,
      restore,
      scrollToTop,
      capture,
      readViewport,
      suspendScroll,
      observeViewportScroll,
    ],
  );
  const updateCurrentOffset = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      currentOffset.current = event.nativeEvent.contentOffset.y;
      updateViewport();
    },
    [updateViewport],
  );

  useEffect(() => {
    mounted.current = true;
    const frames = capturedFrames.current;
    return () => {
      mounted.current = false;
      if (restoreFrame.current !== null) {
        cancelAnimationFrame(restoreFrame.current);
        restoreFrame.current = null;
      }
      // Foreground recovery can queue a captured offset immediately before
      // unmount. The route owns those frames as well as regular restoration.
      frames.forEach(frame => cancelAnimationFrame(frame));
      frames.clear();
    };
  }, []);

  return (
    <NavigationRouteScrollPositionContext.Provider value={position}>
      <NavigationRouteRefreshContext.Provider
        value={pullToRefresh ? refresh.register : null}
      >
        <ScrollView
          ref={scrollViewRef}
          automaticallyAdjustKeyboardInsets
          {...edge.indicatorProps}
          contentContainerStyle={[
            styles.content,
            navigationInset,
            ownedBottomGap !== undefined && { paddingBottom: ownedBottomGap },
            edge.contentStyle,
          ]}
          keyboardShouldPersistTaps="handled"
          onScroll={updateCurrentOffset}
          onScrollBeginDrag={noteTouch}
          onTouchStart={noteTouch}
          refreshControl={
            pullToRefresh ? (
              <RefreshControl
                testID="navigation-route-refresh"
                refreshing={refresh.refreshing}
                onRefresh={refresh.onRefresh}
              />
            ) : undefined
          }
          scrollEnabled={scrollEnabled}
          scrollEventThrottle={16}
          style={[styles.fill, edge.scrollViewStyle]}
          testID={testID}
        >
          {children}
        </ScrollView>
      </NavigationRouteRefreshContext.Provider>
    </NavigationRouteScrollPositionContext.Provider>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1 },
  fill: { flex: 1 },
});
