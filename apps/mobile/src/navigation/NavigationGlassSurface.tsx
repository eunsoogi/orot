import { useContext, useMemo, useState } from 'react';
import { NavigationGlassFallbackSurface } from './NavigationGlassFallbackSurface';
import { useNativeRailDispatch } from './useNativeRailDispatch';
import { useNavigationGeometry } from './NavigationGeometryProvider';
import type { NavigationGeometryRect } from './navigationGeometry';
import { NavigationOverlayLayoutContext } from './navigationOverlayLayout';
import {
  NAVIGATION_SURFACE_HEIGHT,
  ROOT_TAB_SURFACE_HEIGHT,
} from './navigationLayout';
import {
  Platform,
  requireNativeComponent,
  StyleSheet,
  useWindowDimensions,
} from 'react-native';

import type {
  NavigationGlassAction,
  NavigationGlassSurfaceProps,
  NavigationGlassNativeProps,
} from './navigationGlassSurfaceContracts';
export type {
  NavigationGlassAction,
  NavigationGlassActionEvent,
  NavigationGlassActionEventHandler,
  NavigationGlassSurfaceProps,
} from './navigationGlassSurfaceContracts';

const NativeNavigationGlassSurface =
  Platform.OS === 'ios'
    ? requireNativeComponent<NavigationGlassNativeProps>('NavigationGlassView')
    : null;

const emptyActions: readonly NavigationGlassAction[] = [];

const coordinates = ({ x, y, width, height }: NavigationGeometryRect) => [
  x,
  y,
  width,
  height,
];

export function NavigationGlassSurface({
  actions = emptyActions,
  clearChrome,
  children,
  layoutMode,
  onAction,
  railBottomInset,
  railRightInset,
  railTopInset,
  railBackTopInset,
  railAvailableHeight,
  scrollRailPlan,
  shortRailMount,
  actionPresentationRevision,
  bottomHeight,
  isPageDock,
  pageMetricsRequest,
  onPageMetrics,
  style,
  fallbackStyle,
  testID,
}: NavigationGlassSurfaceProps) {
  const { dispatch, actionOwner } = useNativeRailDispatch(
    onAction &&
      (event => {
        if (scrollRailPlan && shortRailMount && !shortRailMount.isMounted())
          return;
        onAction(event);
      }),
    layoutMode === 'left' || layoutMode === 'right',
    scrollRailPlan || actionPresentationRevision
      ? JSON.stringify([scrollRailPlan?.identity, actionPresentationRevision])
      : undefined,
  );
  const overlay = useContext(NavigationOverlayLayoutContext);
  const geometry = useNavigationGeometry();
  // Retry viewport containment without making Back publication self-invalidate.
  const overlayFrame = overlay && coordinates(overlay);
  const physicalFrames =
    layoutMode === 'right' && geometry
      ? [
          coordinates(geometry.windowBounds),
          coordinates(geometry.viewportBounds ?? geometry.windowBounds),
        ]
      : undefined;
  const geometryLayoutRevision =
    physicalFrames && (overlayFrame || railBackTopInset !== undefined)
      ? JSON.stringify([overlayFrame ?? null, ...physicalFrames])
      : overlayFrame
        ? JSON.stringify(overlayFrame)
        : undefined;
  const hasRootTabs = actions.some(action => action.rootTab);
  const { fontScale } = useWindowDimensions();
  const revision = JSON.stringify([fontScale, actions]);
  const [ownMetrics, setOwnMetrics] = useState<{
    revision: string;
    height: number;
  }>();
  const isBottom = layoutMode === undefined || layoutMode === 'bottom';
  const measuredHeight =
    ownMetrics?.revision === revision ? ownMetrics.height : 0;
  const resolvedHeight = Math.max(
    hasRootTabs ? ROOT_TAB_SURFACE_HEIGHT : NAVIGATION_SURFACE_HEIGHT,
    bottomHeight ?? 0,
    measuredHeight,
  );
  const ownRequest =
    isBottom && !pageMetricsRequest ? { revision, actions } : undefined;

  const nativeActions = useMemo(
    () =>
      clearChrome
        ? actions.map(action => ({ ...action, clearChrome: true }))
        : actions,
    [actions, clearChrome],
  );

  if (NativeNavigationGlassSurface) {
    return (
      <NativeNavigationGlassSurface
        geometryLayoutRevision={geometryLayoutRevision}
        isPageDock={isPageDock}
        pageMetricsRequest={pageMetricsRequest ?? ownRequest}
        onPageMetrics={
          pageMetricsRequest
            ? onPageMetrics
            : ({ nativeEvent }) => {
                if (
                  nativeEvent.revision !== revision ||
                  nativeEvent.heights?.length !== actions.length ||
                  !nativeEvent.heights?.every(
                    value => Number.isFinite(value) && value >= 0,
                  )
                )
                  return;
                const height = Math.max(0, ...nativeEvent.heights);
                setOwnMetrics(current =>
                  current?.revision === revision && current.height === height
                    ? current
                    : { revision, height },
                );
              }
        }
        actions={nativeActions}
        layoutMode={layoutMode}
        onAction={dispatch}
        railBottomInset={railBottomInset}
        railRightInset={railRightInset}
        railTopInset={railTopInset}
        railBackTopInset={railBackTopInset}
        railAvailableHeight={railAvailableHeight}
        scrollRailPlan={scrollRailPlan}
        shortRailMountRequest={shortRailMount?.nativeRequest}
        onShortRailMount={
          shortRailMount &&
          (({ nativeEvent }) => shortRailMount.receiveNative(nativeEvent))
        }
        railActionOwner={actionOwner}
        bottomHeight={isBottom ? resolvedHeight : undefined}
        style={[
          styles.surface,
          hasRootTabs && styles.rootTabSurface,
          isBottom ? { height: resolvedHeight } : undefined,
          style,
        ]}
        testID={testID}
      />
    );
  }

  return (
    <NavigationGlassFallbackSurface
      clearChrome={clearChrome}
      actions={actions}
      layoutMode={layoutMode}
      onAction={dispatch}
      scrollRailPlan={scrollRailPlan}
      shortRailMount={shortRailMount}
      railActionOwner={actionOwner}
      style={fallbackStyle ? [style, fallbackStyle] : style}
      testID={testID}
    >
      {children}
    </NavigationGlassFallbackSurface>
  );
}

const styles = StyleSheet.create({
  surface: {
    flexShrink: 0,
    height: NAVIGATION_SURFACE_HEIGHT,
    justifyContent: 'center',
    paddingHorizontal: 0,
  },
  rootTabSurface: { height: ROOT_TAB_SURFACE_HEIGHT },
});
