import { useContext } from 'react';
import { useNavigationWindowObservation } from './NavigationGeometryProvider';
import { NavigationWindowActionAttachment } from './NavigationWindowActionAttachment';
import type { NavigationGeometryRect } from './navigationGeometry';
import type { NavigationGlassAction } from './NavigationGlassSurface';
import {
  measuredRailActionPages,
  measuredRailClip,
} from './navigationMeasuredActionGeometry';
import { NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING } from './navigationRootLayout';

export type NavigationScrollRailPlan = {
  readonly identity: string;
  readonly side: 'left' | 'right';
  readonly clip: NavigationGeometryRect;
  readonly pages: readonly (readonly string[])[];
};

interface RailScope {
  readonly side: 'left' | 'right';
  readonly axis: NavigationGeometryRect | undefined;
  readonly top: number;
  readonly end: number;
  readonly viewport?: NavigationGeometryRect;
}

/** A first short contour cannot create a rail. The consumer supplies the
 * current or narrowly retained physical axis that it already owns. */
export function useMeasuredScrollRail(
  scope: RailScope | undefined,
  actions: readonly NavigationGlassAction[],
  owner: string,
) {
  const observation = useNavigationWindowObservation();
  const { epoch, isCurrent } = useContext(NavigationWindowActionAttachment);
  const { geometry, attachedWindowID, readingWindowID } = observation;
  const current = () =>
    Boolean(
      geometry &&
      attachedWindowID &&
      attachedWindowID === readingWindowID &&
      !observation.presentationDetached &&
      !geometry.hingeObservationPending &&
      isCurrent(epoch) &&
      observation.isReadingCurrent(geometry),
    );
  const clip =
    scope?.axis && geometry && current()
      ? measuredRailClip({
          axis: scope.axis,
          viewport:
            scope.viewport ?? geometry.viewportBounds ?? geometry.windowBounds,
          top: scope.top,
          end: scope.end,
          occupied: [
            ...geometry.reservedRegions
              .filter(region => region.isActive)
              .map(region => region.frame),
            ...(geometry.dockedKeyboardFrame
              ? [geometry.dockedKeyboardFrame]
              : []),
          ],
        })
      : undefined;
  const pages = clip
    ? measuredRailActionPages(
        actions,
        clip.height,
        NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING,
      )
    : [];
  const plan: NavigationScrollRailPlan | undefined =
    scope && clip && pages.length
      ? {
          side: scope.side,
          clip,
          pages,
          identity: JSON.stringify([owner, epoch, scope.side, clip, pages]),
        }
      : undefined;
  return { plan, isCurrent: current };
}
