import { useMemo } from 'react';
import { observedNavigationSide } from './navigationDuoGeometry';
import type {
  NavigationGeometryRect,
  NavigationGeometrySnapshot,
} from './navigationGeometry';
import {
  BOTTOM_NAVIGATION_ROOT_LAYOUT,
  resolveNavigationRootLayout,
} from './navigationRootLayout';
import {
  unprovenRailAuthority,
  useRetainedAttachedRail,
} from './useRetainedAttachedRail';

/** Keep the window rail only when its mounted side matches the route's layout
 * and the route viewport has not changed during a pending hinge sample. */
export function useNavigationViewportRailLayout(
  geometry: NavigationGeometrySnapshot | null,
  active: boolean,
  compact: boolean,
  viewportBounds: NavigationGeometryRect | undefined | null,
) {
  const layout = useMemo(
    () => resolveNavigationRootLayout(geometry, compact),
    [geometry, compact],
  );
  const side = layout.placement === 'right' && (layout.railSide ?? 'right');
  const held = useRetainedAttachedRail(
    geometry,
    active && geometry && side && observedNavigationSide(geometry) === side
      ? layout
      : undefined,
    JSON.stringify([active, compact, viewportBounds]),
  );
  const placement = geometry?.hingeObservationPending
    ? (held?.placement ?? BOTTOM_NAVIGATION_ROOT_LAYOUT)
    : layout;
  return {
    layout: placement,
    authority:
      placement.placement === 'right'
        ? (held?.authority ?? unprovenRailAuthority)
        : undefined,
  };
}
