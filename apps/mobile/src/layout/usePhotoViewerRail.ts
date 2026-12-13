import { useContext } from 'react';
import {
  fitsNavigationRailSegment,
  NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT,
  NAVIGATION_MINIMUM_COLUMN_WIDTH,
  NAVIGATION_ROOT_RAIL_WIDTH,
  NavigationRootLayoutContext,
  navigationSideLane,
} from '../navigation/navigationRootLayout';
import { useNavigationGeometry } from '../navigation/NavigationGeometryProvider';
import { hasNavigationDuoGeometry } from '../navigation/navigationDuoGeometry';

/** Reserve the existing physical sidebar lane only when it fits inside the photo modal. */
export function usePhotoViewerRail(
  width: number,
  height: number,
  insets: { readonly top: number; readonly bottom: number },
) {
  const layout = useContext(NavigationRootLayoutContext);
  const geometry = useNavigationGeometry();
  const observedSide = geometry?.navigationSide;
  const observed =
    geometry &&
    hasNavigationDuoGeometry(geometry) &&
    (observedSide === 'left' || observedSide === 'right') &&
    Math.abs(geometry.windowBounds.width - width) <= 1
      ? { side: observedSide, ...navigationSideLane(geometry, observedSide) }
      : undefined;
  const contextRail = layout.placement === 'right' ? layout : undefined;
  if (!contextRail && !observed) return;
  const side = observed?.side ?? contextRail?.railSide ?? 'right';
  const edge = observed?.edgeInset ?? contextRail?.railRightInset ?? 0;
  const controlWidth =
    (observed?.width ?? contextRail?.railWidth ?? NAVIGATION_ROOT_RAIL_WIDTH) +
    edge;
  const laneWidth = Math.max(
    controlWidth,
    observed?.laneWidth ??
      (side === 'left'
        ? (contextRail?.reservedLeftWidth ?? 0)
        : (contextRail?.reservedRightWidth ?? 0)),
  );
  const top = Math.max(insets.top, contextRail?.railTopInset ?? 0);
  const bottom = Math.max(insets.bottom, contextRail?.railBottomInset ?? 0);
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(edge) ||
    edge < 0 ||
    !Number.isFinite(laneWidth) ||
    (!observed && width - laneWidth < NAVIGATION_MINIMUM_COLUMN_WIDTH) ||
    !fitsNavigationRailSegment(
      height,
      top,
      bottom,
      NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT,
    )
  )
    return;
  return { side, edge, top, bottom, controlWidth, laneWidth };
}
