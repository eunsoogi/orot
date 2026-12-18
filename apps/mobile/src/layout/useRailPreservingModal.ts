import { useContext, useLayoutEffect, useMemo, useRef } from 'react';
import {
  useIsNavigationModalPresenterDetached,
  useNavigationWindowObservation,
} from '../navigation/NavigationGeometryProvider';
import type { NavigationGeometryRect } from '../navigation/navigationGeometry';
import {
  navigationSideLane,
  NavigationRootLayoutContext,
} from '../navigation/navigationRootLayout';
import { measurePhotoViewerRail } from './usePhotoViewerRail';

const noInsets = { top: 0, bottom: 0 };

/** A full-window Duo overlay must not detach the native rail that proves its
 * window and axis. Keep the original page-sheet behavior on compact phones. */
export const measuredModalStyle = (fullWindow: boolean) =>
  fullWindow ? ('overFullScreen' as const) : ('pageSheet' as const);

/** Display-only opening space. Never turn this into a child action receipt. */
export interface PassiveFullscreenRailLane {
  readonly side: 'left' | 'right';
  readonly laneWidth: number;
  readonly windowID?: string;
  readonly windowBounds: NavigationGeometryRect;
}

export interface RailPreservingFullscreenPresentation {
  readonly style: 'fullScreen' | 'overFullScreen';
  readonly passiveRail?: PassiveFullscreenRailLane;
}

/** A nested modal cannot borrow another sensor's actionable placement. */
function useMeasuredModalPresenter(allowWindowProjection: boolean) {
  const { geometry, readingWindowID } = useNavigationWindowObservation();
  const presenterDetached = useIsNavigationModalPresenterDetached();
  const layout = useContext(NavigationRootLayoutContext);
  // The last detached bounds remain useful for display, not a new opening.
  if (presenterDetached || !geometry) return undefined;
  const rail = measurePhotoViewerRail(
    allowWindowProjection
      ? { ...geometry, viewportBounds: geometry.windowBounds }
      : geometry,
    noInsets,
    allowWindowProjection,
  );
  if (rail)
    return {
      side: rail.side,
      laneWidth: rail.laneWidth,
      windowID: readingWindowID,
      windowBounds: geometry.windowBounds,
    };
  if (layout.placement === 'right' && layout.heldModalPresenter === geometry) {
    const side = layout.railSide ?? 'right';
    const { laneWidth } = navigationSideLane(
      {
        ...geometry,
        navigationWidth: layout.railWidth ?? geometry.navigationWidth,
      },
      side,
    );
    return {
      side,
      laneWidth,
      windowID: readingWindowID,
      windowBounds: geometry.windowBounds,
    };
  }
}

export function usePreserveMeasuredModalPresenter(
  allowWindowProjection = false,
) {
  return useMeasuredModalPresenter(allowWindowProjection) !== undefined;
}

/** Keep UIKit's style and passive footprint stable until native dismissal. */
export function useRailPreservingFullscreenPresentation(visible: boolean) {
  const presenter = useMeasuredModalPresenter(false);
  const committed = useRef<RailPreservingFullscreenPresentation | undefined>(
    undefined,
  );
  const opening = useMemo<RailPreservingFullscreenPresentation>(
    () => ({
      style: presenter ? 'overFullScreen' : 'fullScreen',
      passiveRail: presenter,
    }),
    [presenter],
  );

  useLayoutEffect(() => {
    // Capture only the opening presentation; subsequent sensor packets
    // may remeasure the child but cannot restyle an already presented modal.
    committed.current = visible ? (committed.current ?? opening) : undefined;
  }, [visible, opening]);

  return committed.current ?? opening;
}

export function useRailPreservingFullscreen(visible: boolean) {
  return useRailPreservingFullscreenPresentation(visible).style;
}
