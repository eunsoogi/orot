import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import {
  type NativeSyntheticEvent,
  Platform,
  requireNativeComponent,
  StyleSheet,
  View,
  type ViewProps,
} from 'react-native';
import {
  createNavigationGeometrySnapshot,
  type NavigationGeometryPayload,
  type NavigationGeometrySnapshot,
} from './navigationGeometry';
import { observeNavigationTest } from './navigationTestObservation';
import { isAttachedRailReceipt } from './pendingAttachedRail';

type NavigationGeometryReading =
  | (NavigationGeometryPayload & { readonly windowObservationID?: string })
  | { readonly windowDetached: string };

interface NavigationGeometryViewProps extends ViewProps {
  readonly onGeometryChange: (
    event: NativeSyntheticEvent<NavigationGeometryReading>,
  ) => void;
}

const NativeNavigationGeometryView =
  Platform.OS === 'ios'
    ? requireNativeComponent<NavigationGeometryViewProps>(
        'NavigationGeometryView',
      )
    : null;

type NavigationWindowObservation = {
  readonly geometry: NavigationGeometrySnapshot | null;
  readonly readingWindowID?: string;
  readonly attachedWindowID?: string;
  readonly presentationDetached?: true;
};
const NavigationGeometryContext = createContext<NavigationWindowObservation>({
  geometry: null,
});

/** Shares native window geometry with routes while keeping the sensor outside keyboard resizing. */
export function NavigationGeometryProvider({
  children,
}: {
  readonly children: ReactNode;
}) {
  const [observation, setObservation] = useState<NavigationWindowObservation>({
    geometry: null,
  });
  const { geometry } = observation;
  const onGeometryChange = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<NavigationGeometryReading>) => {
      if ('windowDetached' in nativeEvent) {
        // Retire authority for a new modal without resetting visible layout or dispatch.
        setObservation(current =>
          current.attachedWindowID !== undefined &&
          current.attachedWindowID === nativeEvent.windowDetached
            ? {
                ...current,
                attachedWindowID: undefined,
                presentationDetached: true,
              }
            : current,
        );
        return;
      }
      const { windowObservationID, ...payload } = nativeEvent;
      const snapshot = createNavigationGeometrySnapshot(payload);
      // The opt-in XCTest observer receives geometry only; production has no registered sink.
      observeNavigationTest('window-geometry', {
        nativePayload: JSON.stringify(payload),
        normalizedSnapshot: JSON.stringify(snapshot),
      });
      const windowID =
        snapshot && isAttachedRailReceipt(windowObservationID)
          ? windowObservationID
          : undefined;
      setObservation(current => ({
        geometry: snapshot,
        readingWindowID: windowID,
        attachedWindowID: windowID,
        // A geometry-only event has not reattached a sensor we know was detached.
        presentationDetached:
          windowID === undefined ? current.presentationDetached : undefined,
      }));
    },
    [],
  );
  useEffect(() => {
    if (!geometry) return;
    // Observe the committed context value separately from the native event callback.
    observeNavigationTest('window-geometry-context', {
      normalizedSnapshot: JSON.stringify(geometry),
    });
  }, [geometry]);

  return (
    <NavigationGeometryContext.Provider value={observation}>
      <View style={styles.fill}>
        {children}
        {NativeNavigationGeometryView ? (
          <NativeNavigationGeometryView
            collapsable={false}
            onGeometryChange={onGeometryChange}
            pointerEvents="none"
            style={styles.sensor}
            testID="navigation-window-geometry-sensor"
          />
        ) : null}
      </View>
    </NavigationGeometryContext.Provider>
  );
}

/** Returns the latest edge-to-edge window geometry, or null before the native sensor reports it. */
export function useNavigationGeometry(): NavigationGeometrySnapshot | null {
  return useContext(NavigationGeometryContext).geometry;
}

/** An explicit detach retires current attachment without changing which
 * UIWindow produced the still-displayed geometry. Neither ID owns dispatch. */
export function useNavigationWindowObservation() {
  return useContext(NavigationGeometryContext);
}

/** Opening permission is separate from render geometry and current button ownership. */
export function useIsNavigationModalPresenterDetached() {
  const { presentationDetached, readingWindowID, attachedWindowID } =
    useContext(NavigationGeometryContext);
  return (
    presentationDetached === true ||
    (readingWindowID !== undefined && readingWindowID !== attachedWindowID)
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  sensor: { ...StyleSheet.absoluteFill, zIndex: 1 },
});
