import { useState } from 'react';
import { usePhotoViewerRail } from '../layout/usePhotoViewerRail';
import {
  fitsNavigationRailSegment,
  NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT,
  NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING,
  NAVIGATION_MINIMUM_COLUMN_WIDTH,
  resolveNavigationRootLayout,
} from '../navigation/navigationRootLayout';
import { createNavigationGeometrySnapshot } from '../navigation/navigationGeometry';
import { useNavigationGeometry } from '../navigation/NavigationGeometryProvider';

type Frame = { readonly width: number; readonly height: number };
type Inset = { readonly top: number; readonly bottom: number };
type Presentation = 'fullScreen' | 'pageSheet';
const noInsets = { top: 0, bottom: 0 };

export type DietFoodSearchRail = NonNullable<
  ReturnType<typeof usePhotoViewerRail>
>;

/** Keep UIKit's presentation fixed for the lifetime of this editor sheet. */
export function useDietFoodSearchPresentation(open: boolean) {
  const presenterRail = usePhotoViewerRail(noInsets);
  const geometry = useNavigationGeometry();
  // A retained route may present from a lane that excludes its parent's rail.
  // The physical window chooses modal style, never the modal's action axis.
  const windowLayout =
    geometry &&
    resolveNavigationRootLayout(
      createNavigationGeometrySnapshot({
        ...geometry,
        viewportBounds: geometry.windowBounds,
      }),
    );
  const fullEditor =
    windowLayout?.placement === 'right' &&
    (windowLayout.railSide ?? 'right') === geometry?.navigationSide &&
    Boolean(geometry?.navigationFrame);
  const [style, setStyle] = useState<Presentation>('pageSheet');
  return {
    style,
    prepare(savedPortion = false) {
      if (!open)
        setStyle(
          presenterRail || (savedPortion && fullEditor)
            ? 'fullScreen'
            : 'pageSheet',
        );
    },
  };
}

/** Require both the modal's own physical geometry and its measured content lane. */
export function useDietFoodSearchRail(
  frame: Frame | undefined,
  insets: Inset,
  editRailControls?: 2 | 3,
  showRail = true,
) {
  const rail = usePhotoViewerRail(insets, true, Boolean(editRailControls));
  const geometry = useNavigationGeometry();
  // Native geometry and React onLayout can straddle a width-only resize.
  const viewportWidth =
    geometry?.viewportBounds?.width ?? geometry?.windowBounds.width;
  if (
    !showRail ||
    !rail ||
    !frame ||
    Math.abs(frame.height - rail.height) > 1 ||
    frame.width - rail.laneWidth < NAVIGATION_MINIMUM_COLUMN_WIDTH ||
    (editRailControls &&
      (viewportWidth === undefined ||
        Math.abs(frame.width - viewportWidth) > 1 ||
        !fitsNavigationRailSegment(
          rail.height,
          rail.top,
          rail.bottom,
          editRailControls * NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT +
            (editRailControls - 1) * NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING,
        )))
  )
    return;
  return rail;
}
