import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import {
  type NativeSyntheticEvent,
  Platform,
  requireNativeComponent,
  StyleSheet,
  View,
} from 'react-native';
import {
  createNavigationGeometrySnapshot,
  type NavigationGeometryPayload,
  type NavigationGeometrySnapshot,
} from './navigationGeometry';
import { observeNavigationTest } from './navigationTestObservation';
import { isAttachedRailReceipt } from './pendingAttachedRail';
import { sameAttachedTallRailFootprint } from './retainedSidebarContraction';
import { geometryUnderSystemSheet } from './systemSheetGeometry';
import { NavigationWindowActionAttachment } from './NavigationWindowActionAttachment';
import {
  NavigationLocalSurfaceContext,
  useNavigationLocalSurfaceOwner,
  type NavigationLocalSurfaceInitialMetrics,
  type LocalSurfaceViewProps,
} from './NavigationLocalSurfaceContext';

type NavigationGeometryReading =
  | (NavigationGeometryPayload & {
      readonly windowObservationID?: string;
      /** A system sheet, such as the share sheet, is on screen or still closing. */
      readonly systemSheetPresented?: boolean;
    })
  | { readonly windowDetached: string };

interface NavigationGeometryViewProps extends LocalSurfaceViewProps {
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
  readonly isReadingCurrent: (
    reading: NavigationGeometrySnapshot | null,
  ) => boolean;
  readonly readAttachedRailRevision?: () => number;
};
const NavigationGeometryContext = createContext<NavigationWindowObservation>({
  geometry: null,
  isReadingCurrent: () => false,
});

/** Shares native window geometry with routes while keeping the sensor outside keyboard resizing. */
export function NavigationGeometryProvider({
  children,
  initialLocalMetrics,
}: {
  readonly children: ReactNode;
  readonly initialLocalMetrics?: NavigationLocalSurfaceInitialMetrics;
}) {
  // Native delivery can batch a detach and reattachment before React paints.
  // Update the live witness before an already queued button event can run.
  const attachment = useRef<{ windowID?: string; epoch: number }>({ epoch: 0 });
  const isAttachmentCurrent = useCallback(
    (epoch: number) => attachment.current.epoch === epoch,
    [],
  );
  // A queued fixed-control activation cannot reuse the previous visible fit.
  const liveReading = useRef<NavigationGeometrySnapshot | null>(null);
  // Survives a detach, because a full-screen sheet can remove the page view.
  const settledReading = useRef<{
    geometry: NavigationGeometrySnapshot | null;
    windowID?: string;
  }>({ geometry: null });
  const attachedRailRevision = useRef(0);
  const readAttachedRailRevision = useCallback(
    () => attachedRailRevision.current,
    [],
  );
  const isReadingCurrent = useCallback(
    (reading: NavigationGeometrySnapshot | null) =>
      liveReading.current === reading,
    [],
  );
  const [observation, setObservation] = useState<
    NavigationWindowObservation & { readonly attachmentEpoch: number }
  >({
    geometry: null,
    attachmentEpoch: 0,
    isReadingCurrent,
    readAttachedRailRevision,
  });
  const local = useNavigationLocalSurfaceOwner(initialLocalMetrics);
  const { geometry, attachmentEpoch: committedEpoch } = observation;
  const actionAttachment = useMemo(
    () => ({ epoch: committedEpoch, isCurrent: isAttachmentCurrent }),
    [committedEpoch, isAttachmentCurrent],
  );
  const onGeometryChange = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<NavigationGeometryReading>) => {
      if ('windowDetached' in nativeEvent) {
        const { windowID, epoch } = attachment.current;
        if (!windowID || windowID !== nativeEvent.windowDetached) return;
        const nextEpoch = epoch + 1;
        attachment.current = { epoch: nextEpoch };
        liveReading.current = null;
        attachedRailRevision.current += 1;
        // Retire attachment proof without resetting the displayed geometry.
        setObservation(current => ({
          ...current,
          attachedWindowID: undefined,
          attachmentEpoch: nextEpoch,
          presentationDetached: true,
        }));
        return;
      }
      const { windowObservationID, systemSheetPresented, ...payload } =
        nativeEvent;
      const reading = createNavigationGeometrySnapshot(payload);
      const windowID =
        reading && isAttachedRailReceipt(windowObservationID)
          ? windowObservationID
          : undefined;
      const attachedWindowID = attachment.current.windowID;
      const previous = liveReading.current;
      const settled = settledReading.current;
      const covered =
        systemSheetPresented && windowID && windowID === settled.windowID
          ? geometryUnderSystemSheet(
              settled.geometry,
              reading,
              previous === settled.geometry && windowID === attachedWindowID,
            )
          : undefined;
      // Nothing under the sheet changed: controls and their actions stay as is.
      if (covered && covered === previous) return;
      const snapshot = covered ?? reading;
      settledReading.current = { geometry: snapshot, windowID };
      // Equivalent paint cannot renew a retained action without a current window identity.
      if (
        !windowID ||
        windowID !== attachedWindowID ||
        !previous ||
        !snapshot ||
        !sameAttachedTallRailFootprint(previous, snapshot)
      )
        attachedRailRevision.current += 1;
      liveReading.current = snapshot;
      if (windowID && attachedWindowID !== windowID) {
        attachment.current = { windowID, epoch: attachment.current.epoch + 1 };
      }
      const attachmentEpoch = attachment.current.epoch;
      // The opt-in XCTest observer receives geometry only; production has no registered sink.
      observeNavigationTest('window-geometry', {
        nativePayload: JSON.stringify(payload),
        normalizedSnapshot: JSON.stringify(snapshot),
      });
      setObservation(current => ({
        ...current,
        geometry: snapshot,
        attachmentEpoch,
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
    <NavigationLocalSurfaceContext.Provider value={local.value}>
      <NavigationGeometryContext.Provider value={observation}>
        <NavigationWindowActionAttachment.Provider value={actionAttachment}>
          <View
            style={styles.fill}
            experimental_onSafeAreaInsetsChange={local.receiveVisualInsets}
          >
            {children}
            {NativeNavigationGeometryView ? (
              <NativeNavigationGeometryView
                collapsable={false}
                onGeometryChange={onGeometryChange}
                onLocalSurfaceChange={local.receive}
                pointerEvents="none"
                style={styles.sensor}
                testID="navigation-window-geometry-sensor"
              />
            ) : null}
          </View>
        </NavigationWindowActionAttachment.Provider>
      </NavigationGeometryContext.Provider>
    </NavigationLocalSurfaceContext.Provider>
  );
}
/** Returns the latest edge-to-edge window geometry, or null before the native sensor reports it. */
export function useNavigationGeometry(): NavigationGeometrySnapshot | null {
  return useContext(NavigationGeometryContext).geometry;
}

/** An explicit detach retires current attachment without changing which
 * UIWindow produced the still-displayed geometry. Only the scoped epoch is
 * exposed to native action leases; window identifiers remain layout facts. */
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
