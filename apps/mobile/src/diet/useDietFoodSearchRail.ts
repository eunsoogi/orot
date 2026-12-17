import { measuredModalStyle } from '../layout/useRailPreservingModal';
import { useState } from 'react';
import { keyboardOutsideNavigationRail } from '../navigation/keyboardOutsideNavigationRail';
import { useRetainedMeasuredModalRail } from '../layout/useRetainedMeasuredModalRail';
import { isInertRail } from '../navigation/useRetainedAttachedRail';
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
type Presentation = ReturnType<typeof measuredModalStyle>;
const noInsets = { top: 0, bottom: 0 };

export type DietFoodSearchRail = NonNullable<
  ReturnType<typeof useRetainedMeasuredModalRail>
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
          measuredModalStyle(
            Boolean(presenterRail || (savedPortion && fullEditor)),
          ),
        );
    },
  };
}

/** Match the measured horizontal axis; the keyboard can shorten the React
 * body before UIKit publishes its next viewport. Use only the shared visible
 * height so a rail is kept only while all of its controls still fit. */
export function useDietFoodSearchRail(
  frame: Frame | undefined,
  insets: Inset,
  editRailControls?: 2 | 3,
  showRail = true,
  scope?: string,
) {
  const rail = useRetainedMeasuredModalRail(
    insets,
    true,
    JSON.stringify([frame, editRailControls, showRail, scope]),
  );
  const geometry = useNavigationGeometry();
  const viewportWidth =
    geometry?.viewportBounds?.width ?? geometry?.windowBounds.width;
  if (
    !showRail ||
    !rail ||
    !frame ||
    viewportWidth === undefined ||
    Math.abs(frame.width - viewportWidth) > 1 ||
    frame.width - rail.laneWidth < NAVIGATION_MINIMUM_COLUMN_WIDTH
  )
    return;
  const shorterHeight = Math.min(frame.height, rail.height);
  const keyboardOutsideRail = keyboardOutsideNavigationRail(
    isInertRail(rail.authority) && geometry
      ? { ...geometry, hasHinge: true, hingeObservationPending: false }
      : geometry,
  );
  const controls = editRailControls ?? 1;
  const minimum =
    controls * NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT +
    (controls - 1) * NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING;
  const fits = (height: number) =>
    fitsNavigationRailSegment(height, rail.top, rail.bottom, minimum);
  const height = fits(shorterHeight) ? shorterHeight : rail.height;
  if ((!fits(shorterHeight) && !keyboardOutsideRail) || !fits(height)) return;
  return { ...rail, height };
}
