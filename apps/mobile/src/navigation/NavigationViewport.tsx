import {
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { FloatingSettingsInsetContext } from '../layout/floatingSettingsInset';
import { NavigationOcclusionContext } from './useNavigationContentInset';
import { useNavigationGeometry } from './NavigationGeometryProvider';
import { NavigationRootLayoutContext } from './navigationRootLayout';
import { RetainedRootRailActionAttachment } from './NavigationWindowActionAttachment';
import { useNavigationViewportRailLayout } from './useNavigationViewportRailLayout';
import { ViewportRailKeyboardClear } from './useRetainedAttachedRail';
import {
  NavigationContentFrameContext,
  resolveNavigationContentFrame,
} from './navigationContentFrame';
import { observeNavigationTest } from './navigationTestObservation';
import type { NavigationGeometryRect } from './navigationGeometry';
import {
  NavigationCompactChromeContext,
  type NavigationCompactChrome,
} from './NavigationTopChrome';
import {
  useCompactChromeGeometry,
  withNavigationTopClearance,
} from './useCompactChromeGeometry';
import { RegisteredHeaderLaneContext } from './navigationRegisteredHeaderLane';
import { useRegisteredHeaderLane } from './useRegisteredHeaderLane';
import { NavigationViewportContent } from './NavigationViewportContent';
import { NavigationOverlayLayoutContext } from './navigationOverlayLayout';
import { useNavigationFrameDiagnostic } from './navigationVisibilityDiagnostics';
import {
  navigationViewportOcclusion,
  navigationContentRegionStyle,
  sameFrame,
  useNavigationViewportMeasurement,
} from './navigationViewportMeasurement';
export function NavigationViewport({
  children,
  actionBar,
  childHandlesSafeArea,
  active = true,
  compact,
}: {
  readonly children: ReactNode;
  readonly actionBar: ReactNode;
  readonly childHandlesSafeArea: boolean;
  readonly active?: boolean;
  readonly compact?: NavigationCompactChrome;
}) {
  const [contentFrame, setContentFrame] =
    useState<NavigationGeometryRect | null>(null);
  const [actionFrame, setActionFrame] = useState<NavigationGeometryRect | null>(
    null,
  );
  const geometry = useNavigationGeometry();
  const { viewportBounds, measureViewport } = useNavigationViewportMeasurement(
    geometry?.windowBounds,
  );
  const { layout, keyboardClear } = useNavigationViewportRailLayout(
    geometry,
    active,
    Boolean(compact),
    viewportBounds,
    compact?.headerOwner,
  );
  const sharedFrame = useMemo(
    () =>
      resolveNavigationContentFrame(
        geometry,
        layout,
        viewportBounds
          ? {
              ...viewportBounds,
              x:
                viewportBounds.x +
                (geometry?.viewportBounds?.x ?? geometry?.windowBounds.x ?? 0),
              y:
                viewportBounds.y +
                (geometry?.viewportBounds?.y ?? geometry?.windowBounds.y ?? 0),
            }
          : null,
        true,
      ),
    [geometry, layout, viewportBounds],
  );
  const safeAreaInsets = useContext(SafeAreaInsetsContext);
  const visibleSide =
    sharedFrame?.side ??
    (layout.placement === 'right' ? (layout.railSide ?? 'right') : 'bottom');
  const viewport = sharedFrame?.viewportFrame;
  const available = sharedFrame?.availableContentFrame;
  const header = useRegisteredHeaderLane(
    active ? compact?.headerOwner : undefined,
    available,
  );
  const consumed =
    viewport && available
      ? {
          top: available.y - viewport.y,
          left: available.x - viewport.x,
          right: viewport.x + viewport.width - available.x - available.width,
          bottom: viewport.y + viewport.height - available.y - available.height,
        }
      : null;
  const occlusion = navigationViewportOcclusion({
    layout,
    visibleSide,
    consumed,
    safeAreaInsets,
    contentFrame,
    actionFrame,
    viewport,
    available,
    safeArea: geometry?.safeAreaFrame,
  });
  const {
    chrome,
    frame,
    plan,
    clearance,
    settingsPlacement,
    floatingSettings,
    hosted,
    topPages,
  } = useCompactChromeGeometry(
    compact,
    layout,
    geometry,
    available,
    viewportBounds?.width,
    consumed,
    safeAreaInsets,
    header.lane,
  );
  const fittedProbe = hosted ? header.lane?.probe : undefined;
  const headingBinding = useMemo(
    () =>
      fittedProbe && header.binding
        ? { ...header.binding, fittedProbe }
        : header.binding,
    [header.binding, fittedProbe],
  );
  const presentationFrame = withNavigationTopClearance(sharedFrame, clearance);
  useEffect(() => {
    if (active && presentationFrame)
      observeNavigationTest('navigation-content-frame', {
        frame: JSON.stringify(presentationFrame),
      });
  }, [active, presentationFrame]);
  useNavigationFrameDiagnostic(
    active,
    presentationFrame?.availableContentFrame,
    contentFrame,
  );
  return (
    <NavigationCompactChromeContext.Provider value={chrome}>
      <NavigationRootLayoutContext.Provider value={layout}>
        <NavigationContentFrameContext.Provider value={presentationFrame}>
          <NavigationOcclusionContext.Provider value={occlusion}>
            <View
              ref={floatingSettings.viewport}
              collapsable={false}
              style={styles.fill}
              onLayout={({ nativeEvent: { layout: bounds } }) =>
                measureViewport(bounds)
              }
              testID="navigation-visible-viewport"
            >
              <View
                ref={header.content}
                collapsable={false}
                onLayout={({ nativeEvent: { layout: bounds } }) =>
                  setContentFrame(previous =>
                    previous && sameFrame(previous, bounds) ? previous : bounds,
                  )
                }
                style={[
                  styles.fill,
                  navigationContentRegionStyle(consumed, clearance),
                ]}
                testID="navigation-content-region"
              >
                <NavigationViewportContent
                  consumed={Boolean(consumed)}
                  safeAreaInsets={safeAreaInsets}
                  frame={presentationFrame?.availableContentFrame}
                  childHandlesSafeArea={childHandlesSafeArea}
                >
                  <FloatingSettingsInsetContext.Provider
                    value={floatingSettings}
                  >
                    <RegisteredHeaderLaneContext.Provider
                      value={headingBinding}
                    >
                      {children}
                    </RegisteredHeaderLaneContext.Provider>
                  </FloatingSettingsInsetContext.Provider>
                </NavigationViewportContent>
              </View>
              <View
                pointerEvents="box-none"
                style={styles.overlay}
                testID="navigation-action-bar-overlay"
                onLayout={({ nativeEvent: { layout: bounds } }) =>
                  setActionFrame(previous =>
                    previous && sameFrame(previous, bounds) ? previous : bounds,
                  )
                }
              >
                <NavigationOverlayLayoutContext.Provider value={actionFrame}>
                  <ViewportRailKeyboardClear.Provider value={keyboardClear}>
                    <RetainedRootRailActionAttachment
                      validate={
                        layout.placement === 'right'
                          ? layout.retainedRailActivation
                          : undefined
                      }
                    >
                      {actionBar}
                    </RetainedRootRailActionAttachment>
                  </ViewportRailKeyboardClear.Provider>
                </NavigationOverlayLayoutContext.Provider>
              </View>
              {compact && (plan.height > 0 || compact.settings) ? (
                <View pointerEvents="box-none" style={frame}>
                  {compact.renderTop(
                    topPages,
                    plan.columns,
                    settingsPlacement,
                    hosted,
                  )}
                </View>
              ) : null}
            </View>
          </NavigationOcclusionContext.Provider>
        </NavigationContentFrameContext.Provider>
      </NavigationRootLayoutContext.Provider>
    </NavigationCompactChromeContext.Provider>
  );
}
const styles = StyleSheet.create({
  fill: { flex: 1 },
  overlay: { bottom: 0, left: 0, position: 'absolute', right: 0, zIndex: 1 },
});
