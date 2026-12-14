import { useState } from 'react';
import { useWindowDimensions } from 'react-native';
import { resolveAdaptiveColumns } from '../layout/adaptiveColumnsPlan';
import { appSpacing } from '../layout/appSpacing';
import { pageHeadingHorizontalInset } from '../layout/pageHeadingPresentation';
import { useNavigationGeometry } from '../navigation/NavigationGeometryProvider';
import { useNavigationContentFrame } from '../navigation/navigationContentFrame';
import { useNavigationOcclusion } from '../navigation/useNavigationContentInset';
import { dietMealCardMaximumWidth as maximumCardWidth } from './mealCardStyles';

const minimumCardWidth = 280;

/** Both Diet grids fit cards to one usable navigation region, not the whole display. */
export function useDietMealGridPlan(
  count: number,
  gap: number = appSpacing.lg,
) {
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const geometry = useNavigationGeometry();
  const { systemInsets, viewportInsets } = useNavigationOcclusion();
  const frame = useNavigationContentFrame()?.availableContentFrame;
  const leadingEdge = Math.max(systemInsets.left, viewportInsets.left);
  const trailingEdge = Math.max(systemInsets.right, viewportInsets.right);
  // A fold or rotation may change the shell frame before the list reports layout again.
  const laneWidth = Math.min(
    windowWidth - leadingEdge - trailingEdge,
    frame?.width ?? windowWidth,
  );
  // Both grids are direct children of the inset Diet page body.
  const x =
    (frame?.x ?? (geometry?.windowBounds.x ?? 0) + leadingEdge) +
    pageHeadingHorizontalInset;
  const bodyWidth = Math.max(
    0,
    Math.min(measuredWidth, laneWidth - 2 * pageHeadingHorizontalInset),
  );
  const region =
    bodyWidth > 0
      ? resolveAdaptiveColumns({
          windowWidth,
          fontScale,
          systemInsets,
          viewportInsets,
          measuredBounds: { x, width: bodyWidth },
          safeAreaFrame: geometry?.safeAreaFrame,
          usableRegions: geometry?.usableRegions,
          hasSecondary: false,
        })
      : null;
  const width = region?.primaryWidth ?? 0;
  const columns =
    count > 1 &&
    fontScale < 2 &&
    width >= 2 * minimumCardWidth * Math.max(1, fontScale) + gap
      ? 2
      : 1;
  const cardWidth = width
    ? Math.min(maximumCardWidth, (width - gap * (columns - 1)) / columns)
    : undefined;

  return {
    setMeasuredWidth,
    columns,
    cardWidth,
    width: region
      ? Math.min(width, columns * maximumCardWidth + (columns - 1) * gap)
      : undefined,
    availableWidth: region?.primaryWidth,
    leadingInset: region?.leadingInset,
  };
}
