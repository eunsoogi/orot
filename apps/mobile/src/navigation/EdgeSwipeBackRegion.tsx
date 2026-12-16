import type { ReactNode } from 'react';
import { useMemo, useRef } from 'react';
import { PanResponder, StyleSheet, View } from 'react-native';
import type { PanResponderGestureState } from 'react-native';
import type { NavigationController } from './navigationController';

const edgeWidth = 32;
const activationDistance = 12;
const completionDistance = 72;
const horizontalDominance = 1.2;

interface EdgeGestureProgress {
  readonly x0: number;
  readonly dx: number;
  readonly dy: number;
}

export type EdgeSwipeRouteBack = Readonly<{
  owner: object;
  available: () => boolean;
  request: () => Promise<boolean>;
}>;

interface BackAvailability {
  readonly canGoBack: boolean;
  readonly isTransitioning: boolean;
}

export function shouldClaimEdgeBackGesture(
  gesture: EdgeGestureProgress,
  availability: BackAvailability,
): boolean {
  return (
    availability.canGoBack &&
    !availability.isTransitioning &&
    gesture.x0 >= 0 &&
    gesture.x0 <= edgeWidth &&
    gesture.dx >= activationDistance &&
    gesture.dx > Math.abs(gesture.dy) * horizontalDominance
  );
}

export function shouldCompleteEdgeBackGesture(
  gesture: Pick<PanResponderGestureState, 'dx' | 'dy'>,
): boolean {
  return (
    gesture.dx >= completionDistance &&
    gesture.dx > Math.abs(gesture.dy) * horizontalDominance
  );
}

export function requestBackAfterEdgeGesture<Name extends string>(
  controller: NavigationController<Name>,
  gesture: Pick<PanResponderGestureState, 'dx' | 'dy'>,
): Promise<boolean> {
  return shouldCompleteEdgeBackGesture(gesture)
    ? controller.requestBack()
    : Promise.resolve(false);
}

export interface EdgeSwipeBackRegionProps<Name extends string> {
  readonly children: ReactNode;
  readonly controller?: NavigationController<Name>;
  readonly routeBack?: EdgeSwipeRouteBack;
  readonly testID?: string;
}

export function EdgeSwipeBackRegion<Name extends string>({
  children,
  controller,
  routeBack,
  testID,
}: EdgeSwipeBackRegionProps<Name>) {
  const latest = useRef(routeBack);
  latest.current = routeBack;
  const gestureOwner = useRef<object | null>(null);
  const touchStartX = useRef<number | null>(null);
  const preGrantMovement = useRef<{ dx: number; dy: number } | null>(null);
  const responder = useMemo(() => {
    // Keep the wrapper mounted as a retained root gains or loses its in-place
    // Back owner. A gesture cannot transfer to a new owner mid-swipe.
    const readBack = () => {
      const custom = latest.current;
      if (custom)
        return custom.available()
          ? { owner: custom.owner, request: custom.request }
          : undefined;
      const current = controller?.getSnapshot();
      return current?.canGoBack && !current.isTransitioning && controller
        ? { owner: current.currentRoute, request: controller.requestBack }
        : undefined;
    };
    const reset = () => {
      gestureOwner.current = null;
      touchStartX.current = null;
      preGrantMovement.current = null;
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onStartShouldSetPanResponderCapture: event => {
        reset();
        gestureOwner.current = readBack()?.owner ?? null;
        const startX = event.nativeEvent.pageX;
        touchStartX.current =
          event.nativeEvent.touches.length === 1 && Number.isFinite(startX)
            ? startX
            : null;
        return false;
      },
      onMoveShouldSetPanResponderCapture: (_event, gesture) => {
        const x0 = touchStartX.current;
        const shouldClaim =
          x0 !== null &&
          gestureOwner.current !== null &&
          readBack()?.owner === gestureOwner.current &&
          gesture.numberActiveTouches === 1 &&
          shouldClaimEdgeBackGesture(
            { x0, dx: gesture.dx, dy: gesture.dy },
            { canGoBack: true, isTransitioning: false },
          );
        if (shouldClaim) {
          preGrantMovement.current = { dx: gesture.dx, dy: gesture.dy };
        }
        return shouldClaim;
      },
      onPanResponderTerminationRequest: () => true,
      onPanResponderMove: (_event, gesture) => {
        if (gesture.numberActiveTouches !== 1) reset();
      },
      onPanResponderRelease: (_event, gesture) => {
        const owner = gestureOwner.current;
        const back = readBack();
        const claimed = preGrantMovement.current;
        reset();
        if (
          owner &&
          back?.owner === owner &&
          claimed &&
          shouldCompleteEdgeBackGesture({
            dx: claimed.dx + gesture.dx,
            dy: claimed.dy + gesture.dy,
          })
        )
          back.request().then(
            () => undefined,
            () => undefined,
          );
      },
      // A system or scroll-view cancellation is not a completed back gesture.
      onPanResponderTerminate: reset,
    });
  }, [controller]);

  return (
    <View
      {...(routeBack || controller ? responder.panHandlers : {})}
      style={styles.fill}
      testID={testID ?? (controller ? 'edge-swipe-back-region' : undefined)}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
