import { useContext } from 'react';
import { useNavigationWindowObservation } from './NavigationGeometryProvider';
import { NavigationWindowActionAttachment } from './NavigationWindowActionAttachment';
import type { NavigationGeometryRect } from './navigationGeometry';
import type { NavigationGlassAction } from './NavigationGlassSurface';
import { navigationShortRailPlan } from './navigationShortRailPlan';
import { NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING } from './navigationRootLayout';

export type NavigationScrollRailPlan = {
  readonly identity: string;
  readonly owner: string;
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
  revision?: string,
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
  const resolved =
    scope?.axis && geometry && current()
      ? navigationShortRailPlan({
          axis: scope.axis,
          controls: actions,
          gap: NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING,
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
  const plan: NavigationScrollRailPlan | undefined =
    scope && resolved
      ? {
          side: scope.side,
          owner: JSON.stringify([owner, epoch]),
          ...resolved,
          identity: JSON.stringify([
            owner,
            epoch,
            scope.side,
            resolved,
            revision,
          ]),
        }
      : undefined;
  return { plan, isCurrent: current };
}
