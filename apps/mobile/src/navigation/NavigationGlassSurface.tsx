import { useContext, useMemo, useState, type ReactNode } from 'react';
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
  type NativeSyntheticEvent,
  Platform,
  requireNativeComponent,
  StyleSheet,
  useWindowDimensions,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from 'react-native';

export interface NavigationGlassAction {
  readonly id: string;
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly accessibilityHint?: string;
  readonly testID: string;
  readonly systemImageName?: string;
  readonly disabled?: boolean;
  readonly busy?: boolean;
  readonly primary?: boolean;
  /** Danger tone wins over primary so a delete never renders as the brand action. */
  readonly destructive?: boolean;
  readonly railAnchor?: 'default' | 'top' | 'bottom';
  readonly selected?: boolean;
  /** Keeps root-only sizing and selected glass from leaking into contextual actions. */
  readonly rootTab?: boolean;
  readonly showsTitleWithSystemImage?: boolean;
  readonly titleBelowImage?: boolean;
  readonly layoutWidth?: number;
}

export interface NavigationGlassActionEvent {
  readonly id: string;
  readonly railAuthority?: string;
}

export type NavigationGlassActionEventHandler = (
  event: NativeSyntheticEvent<NavigationGlassActionEvent>,
) => void;

export interface NavigationGlassSurfaceProps {
  readonly children: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
  readonly fallbackStyle?: StyleProp<ViewStyle>;
  readonly clearChrome?: boolean;
  readonly testID: string;
  readonly actions?: readonly NavigationGlassAction[];
  readonly onAction?: NavigationGlassActionEventHandler;
  readonly layoutMode?: 'bottom' | 'left' | 'right';
  readonly railTopInset?: number;
  readonly railBackTopInset?: number;
  readonly railBottomInset?: number;
  readonly railRightInset?: number;
  /** Explicit window extent after keyboard avoidance, independent of React host bounds. */
  readonly railAvailableHeight?: number;
  readonly dispatchRailAuthority?: string;
  readonly bottomHeight?: number;
  readonly isPageDock?: boolean;
  readonly pageMetricsRequest?: {
    readonly revision: string;
    readonly actions: readonly NavigationGlassAction[];
  };
  readonly onPageMetrics?: (
    event: NativeSyntheticEvent<{
      revision: string;
      width: number;
      widths: number[];
      baselineWidths?: number[];
      heights: number[];
      category?: string;
    }>,
  ) => void;
}

interface NavigationGlassNativeProps extends ViewProps {
  readonly geometryLayoutRevision?: string;
  readonly actions?: readonly NavigationGlassAction[];
  readonly onAction?: NavigationGlassActionEventHandler;
  readonly layoutMode?: 'bottom' | 'left' | 'right';
  readonly railTopInset?: number;
  readonly railBackTopInset?: number;
  readonly railBottomInset?: number;
  readonly railRightInset?: number;
  readonly railAvailableHeight?: number;
  readonly dispatchRailAuthority?: string;
  readonly bottomHeight?: number;
  readonly isPageDock?: boolean;
  readonly pageMetricsRequest?: NavigationGlassSurfaceProps['pageMetricsRequest'];
  readonly onPageMetrics?: NavigationGlassSurfaceProps['onPageMetrics'];
}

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
  dispatchRailAuthority,
  bottomHeight,
  isPageDock,
  pageMetricsRequest,
  onPageMetrics,
  style,
  fallbackStyle,
  testID,
}: NavigationGlassSurfaceProps) {
  const dispatch = useNativeRailDispatch(onAction, dispatchRailAuthority);
  const overlay = useContext(NavigationOverlayLayoutContext);
  const geometry = useNavigationGeometry();
  // Retry native containment when the viewport changes without a new overlay frame.
  // Exclude Back frames so publication cannot self-invalidate.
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
        dispatchRailAuthority={dispatchRailAuthority}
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
