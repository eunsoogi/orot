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
import {
  measureNavigationBottomOcclusion,
  measureNavigationSafeBottom,
  resolveNavigationOcclusion,
} from './navigationLayout';
import {
  NavigationRootLayoutContext,
  resolveNavigationRootLayout,
} from './navigationRootLayout';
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
import { NavigationViewportContent } from './NavigationViewportContent';
import { NavigationOverlayLayoutContext } from './navigationOverlayLayout';
import { useNavigationFrameDiagnostic } from './navigationVisibilityDiagnostics';
import {
  sameFrame,
  useNavigationViewportMeasurement,
} from './navigationViewportMeasurement';
/** Shares shell geometry with the bar, preserves routes beside reserved lanes, and separates scroll-only action overlap. */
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
  const layout = useMemo(
    () => resolveNavigationRootLayout(geometry, Boolean(compact)),
    [geometry, compact],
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
  const consumed =
    viewport && available
      ? {
          top: available.y - viewport.y,
          left: available.x - viewport.x,
          right: viewport.x + viewport.width - available.x - available.width,
          bottom: viewport.y + viewport.height - available.y - available.height,
        }
      : null;
  const occlusionInput = {
    placement:
      visibleSide === 'bottom' ? ('bottom' as const) : ('right' as const),
    reservedRightWidth:
      consumed?.right ??
      (layout.placement === 'right' ? layout.reservedRightWidth : 0),
    reservedLeftWidth: consumed?.left ?? 0,
    systemBottomInset: consumed?.bottom ?? 0,
    systemInsets: {
      top: safeAreaInsets?.top ?? 0,
      right: safeAreaInsets?.right ?? 0,
      bottom: safeAreaInsets?.bottom ?? 0,
      left: safeAreaInsets?.left ?? 0,
    },
  };
  const viewportOcclusion = resolveNavigationOcclusion({
    ...occlusionInput,
    measuredBottomActionOcclusion: null,
  });
  const measuredBottomActionOcclusion =
    contentFrame && actionFrame
      ? measureNavigationBottomOcclusion(
          contentFrame,
          actionFrame,
          consumed ? 0 : viewportOcclusion.viewportInsets.bottom,
        )
      : null;
  const resolvedOcclusion = resolveNavigationOcclusion({
    ...occlusionInput,
    measuredBottomActionOcclusion,
  });
  // Every route shares one bottom edge. Keep fixed controls and final items clear without
  // clipping every intermediate item at that edge or reserving it above a keyboard.
  const safeArea = geometry?.safeAreaFrame;
  const scrollSafeBottom = measureNavigationSafeBottom(viewport, safeArea) ?? 0;
  const occlusion = {
    ...resolvedOcclusion,
    contentBottomSafeInset: measureNavigationSafeBottom(available, safeArea),
    scrollContentInsets: {
      ...resolvedOcclusion.scrollContentInsets,
      bottom: Math.max(
        resolvedOcclusion.scrollContentInsets.bottom,
        scrollSafeBottom,
      ),
    },
  };
  // The measured parent shrinks with KeyboardAvoidingView. Derive its edge clearance once,
  // rather than deducting the full-window home area again above an already visible keyboard.
  const { chrome, frame, plan, clearance, settingsOffset, floatingInset } =
    useCompactChromeGeometry(
      compact,
      layout,
      geometry,
      available,
      viewportBounds?.width,
      consumed,
      safeAreaInsets,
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
  const contentRegionStyle = consumed
    ? [
        styles.fill,
        {
          position: 'absolute' as const,
          ...consumed,
          top: consumed.top + clearance,
        },
      ]
    : [styles.fill, { marginTop: clearance }];
  return (
    <NavigationCompactChromeContext.Provider value={chrome}>
      <NavigationRootLayoutContext.Provider value={layout}>
        <NavigationContentFrameContext.Provider value={presentationFrame}>
          <NavigationOcclusionContext.Provider value={occlusion}>
            <View
              style={styles.fill}
              onLayout={({ nativeEvent: { layout: bounds } }) =>
                measureViewport(bounds)
              }
              testID="navigation-visible-viewport"
            >
              <View
                onLayout={({ nativeEvent: { layout: bounds } }) =>
                  setContentFrame(previous =>
                    previous && sameFrame(previous, bounds) ? previous : bounds,
                  )
                }
                style={contentRegionStyle}
                testID="navigation-content-region"
              >
                <NavigationViewportContent
                  consumed={Boolean(consumed)}
                  safeAreaInsets={safeAreaInsets}
                  frame={presentationFrame?.availableContentFrame}
                  childHandlesSafeArea={childHandlesSafeArea}
                >
                  <FloatingSettingsInsetContext.Provider value={floatingInset}>
                    {children}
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
                  {actionBar}
                </NavigationOverlayLayoutContext.Provider>
              </View>
              {compact && (plan.height > 0 || compact.settings) ? (
                <View pointerEvents="box-none" style={frame}>
                  {compact.renderTop(
                    chrome.directCount ?? 0,
                    plan.columns,
                    settingsOffset,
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
