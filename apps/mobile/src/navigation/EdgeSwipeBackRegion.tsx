import type { ReactNode } from 'react';
import {
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react';
import { PanResponder, StyleSheet, View } from 'react-native';
import type { PanResponderGestureState } from 'react-native';
import type { NavigationController } from './navigationController';
import { NavigationWindowActionAttachment } from './NavigationWindowActionAttachment';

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
  /** Only stack fallbacks capture the published route generation. */
  readRouteEpoch?: () => object;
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
  const capture = useRef<{ owner: object; routeEpoch?: object } | null>(null);
  const touchStartX = useRef<number | null>(null);
  const preGrantMovement = useRef<{ dx: number; dy: number } | null>(null);
  const attachment = useContext(NavigationWindowActionAttachment);
  const stackOwner = routeBack?.readRouteEpoch ? routeBack.owner : undefined;
  const installation = useMemo(
    () => (stackOwner ? { attachment } : undefined),
    [attachment, stackOwner],
  );
  const installed = useRef<typeof installation>(undefined);
  const reset = useCallback(() => {
    capture.current = null;
    touchStartX.current = null;
    preGrantMovement.current = null;
  }, []);
  useLayoutEffect(() => {
    if (!installation) return;
    installed.current = installation;
    return () => {
      installed.current = undefined;
      reset();
    };
  }, [installation, reset]);

  const responder = useMemo(() => {
    // Old handlers cannot consume a fresh capture after this scene has
    // dropped compact Back or moved to another UIWindow and reinstalled it.
    const isInstalled = () =>
      installed.current === installation &&
      (!installation ||
        installation.attachment.isCurrent(installation.attachment.epoch));
    type Back = Pick<
      EdgeSwipeRouteBack,
      'owner' | 'request' | 'readRouteEpoch'
    >;
    const readBack = (): Back | undefined => {
      const custom = latest.current;
      if (custom) return custom.available() ? custom : undefined;
      const current = controller?.getSnapshot();
      return current?.canGoBack && !current.isTransitioning && controller
        ? { owner: current.currentRoute, request: controller.requestBack }
        : undefined;
    };
    const ownsCapture = (back: Back | undefined) =>
      !!back &&
      capture.current?.owner === back.owner &&
      capture.current.routeEpoch === back.readRouteEpoch?.();

    return PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onStartShouldSetPanResponderCapture: event => {
        if (!isInstalled()) return false;
        reset();
        const back = readBack();
        if (back)
          capture.current = {
            owner: back.owner,
            routeEpoch: back.readRouteEpoch?.(),
          };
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
          isInstalled() &&
          x0 !== null &&
          ownsCapture(readBack()) &&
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
        if (isInstalled() && gesture.numberActiveTouches !== 1) reset();
      },
      onPanResponderRelease: (_event, gesture) => {
        if (!isInstalled()) return;
        const back = readBack();
        const owned = ownsCapture(back);
        const claimed = preGrantMovement.current;
        reset();
        if (
          back &&
          owned &&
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
      onPanResponderTerminate: () => {
        if (isInstalled()) reset();
      },
    });
  }, [controller, installation, reset]);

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
