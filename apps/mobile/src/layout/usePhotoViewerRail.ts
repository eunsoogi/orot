import { useContext } from 'react';
import {
  fitsNavigationRailSegment,
  NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT,
  NAVIGATION_MINIMUM_COLUMN_WIDTH,
  NAVIGATION_ROOT_RAIL_WIDTH,
  NavigationRootLayoutContext,
} from '../navigation/navigationRootLayout';

/** Reserve the existing physical sidebar lane only when it fits inside the photo modal. */
export function usePhotoViewerRail(
  width: number,
  height: number,
  insets: { readonly top: number; readonly bottom: number },
) {
  const layout = useContext(NavigationRootLayoutContext);
  if (layout.placement !== 'right') return;
  const side = layout.railSide ?? 'right';
  const edge = layout.railRightInset;
  const controlWidth = NAVIGATION_ROOT_RAIL_WIDTH + edge;
  const laneWidth = Math.max(
    controlWidth,
    side === 'left'
      ? (layout.reservedLeftWidth ?? 0)
      : layout.reservedRightWidth,
  );
  const top = Math.max(insets.top, layout.railTopInset);
  const bottom = Math.max(insets.bottom, layout.railBottomInset);
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(edge) ||
    edge < 0 ||
    !Number.isFinite(laneWidth) ||
    width - laneWidth < NAVIGATION_MINIMUM_COLUMN_WIDTH ||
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
