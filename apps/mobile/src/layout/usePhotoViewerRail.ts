import { useNavigationGeometry } from '../navigation/NavigationGeometryProvider';
import {
  fitsNavigationRailSegment,
  NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT,
  navigationSideLane,
  resolveNavigationRootLayout,
} from '../navigation/navigationRootLayout';

/** Resolve the same app sidebar in the modal's own geometry, never its parent route. */
export function usePhotoViewerRail(insets: {
  readonly top: number;
  readonly bottom: number;
}) {
  const geometry = useNavigationGeometry();
  if (!geometry) return;
  const layout = resolveNavigationRootLayout(geometry);
  if (layout.placement !== 'right') return;
  const { windowBounds: window, viewportBounds: viewport = window } = geometry;
  // A scene's full-screen rail may not be applied to a contracted presentation.
  if (
    Math.abs(viewport.x - window.x) > 1 ||
    Math.abs(viewport.y - window.y) > 1 ||
    Math.abs(viewport.width - window.width) > 1 ||
    Math.abs(viewport.height - window.height) > 1
  )
    return;
  const side = layout.railSide ?? 'right';
  const { laneWidth, width } = navigationSideLane(geometry, side);
  const edge = layout.railRightInset;
  const { height } = window;
  const top = Math.max(insets.top, layout.railTopInset);
  const bottom = Math.max(insets.bottom, layout.railBottomInset);
  if (
    !fitsNavigationRailSegment(
      height,
      top,
      bottom,
      NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT,
    )
  )
    return;
  return {
    side,
    edge,
    top,
    bottom,
    height,
    controlWidth: width + edge,
    laneWidth,
  };
}
