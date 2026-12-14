import { useNavigationGeometry } from '../navigation/NavigationGeometryProvider';
import {
  fitsNavigationRailSegment,
  NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT,
  NAVIGATION_MINIMUM_COLUMN_WIDTH,
  NAVIGATION_ROOT_RAIL_WIDTH,
  navigationSideLane,
  resolveNavigationRootLayout,
} from '../navigation/navigationRootLayout';

type Frame = { readonly width: number; readonly height: number };

export interface DietFoodSearchRail {
  readonly side: 'left' | 'right';
  readonly edge: number;
  readonly top: number;
  readonly bottom: number;
  readonly height: number;
  readonly controlWidth: number;
  readonly laneWidth: number;
}

/** Only the sheet sensor can attest its physical edge; the presenter may be larger or differ. */
export function useDietFoodSearchRail(
  frame: Frame | undefined,
  insets: { readonly top: number; readonly bottom: number },
): DietFoodSearchRail | undefined {
  return resolveDietFoodSearchRail(useNavigationGeometry(), frame, insets);
}

export function resolveDietFoodSearchRail(
  geometry: ReturnType<typeof useNavigationGeometry>,
  frame: Frame | undefined,
  insets: { readonly top: number; readonly bottom: number },
): DietFoodSearchRail | undefined {
  const layout = resolveNavigationRootLayout(geometry);
  if (!geometry || !frame || layout.placement !== 'right') return;
  const { windowBounds, viewportBounds = windowBounds } = geometry;
  const side = layout.railSide ?? 'right';
  const edge = layout.railRightInset;
  const controlWidth = (layout.railWidth ?? NAVIGATION_ROOT_RAIL_WIDTH) + edge;
  const laneWidth = Math.max(
    controlWidth,
    navigationSideLane(geometry, side).laneWidth,
  );
  // Translate the shared window rail segment to this modal's viewport coordinates.
  const height = Math.min(frame.height, viewportBounds.height);
  const viewportTop = viewportBounds.y - windowBounds.y;
  const top = Math.max(insets.top, layout.railTopInset - viewportTop);
  const bottom = Math.max(
    insets.bottom,
    viewportTop + height - (windowBounds.height - layout.railBottomInset),
  );
  if (
    Math.min(frame.width, viewportBounds.width) - laneWidth <
      NAVIGATION_MINIMUM_COLUMN_WIDTH ||
    !fitsNavigationRailSegment(
      height,
      top,
      bottom,
      NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT,
    )
  )
    return;
  return { side, edge, top, bottom, height, controlWidth, laneWidth };
}
