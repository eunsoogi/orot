import { useMemo } from 'react';
import { observedNavigationSide } from './navigationDuoGeometry';
import { useNavigationWindowObservation } from './NavigationGeometryProvider';
import { keyboardOutsideNavigationRail } from './keyboardOutsideNavigationRail';
import type {
  NavigationGeometryRect,
  NavigationGeometrySnapshot,
} from './navigationGeometry';
import {
  BOTTOM_NAVIGATION_ROOT_LAYOUT,
  resolveNavigationRootLayout,
  type NavigationRootLayout,
} from './navigationRootLayout';
import { useRetainedAttachedRail } from './useRetainedAttachedRail';

const paintedRailReadings = new WeakMap<
  NavigationRootLayout,
  NavigationGeometrySnapshot
>();

/** Only the exact layout issued by this still-attached viewport owns the prior reading. */
export function retainedPaintedRailReading(
  layout: NavigationRootLayout,
  reading: NavigationGeometrySnapshot | null,
) {
  return layout.placement === 'right' && layout.heldModalPresenter === reading
    ? paintedRailReadings.get(layout)
    : undefined;
}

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
  const { readingWindowID, attachedWindowID } =
    useNavigationWindowObservation();
  const observedLayout = useMemo(
    () => ({ layout, readingWindowID }),
    [layout, readingWindowID],
  );
  const held = useRetainedAttachedRail(
    geometry,
    active && geometry && side && observedNavigationSide(geometry) === side
      ? observedLayout
      : undefined,
    JSON.stringify([active, compact, viewportBounds]),
  );
  const placement =
    held?.placement.layout ??
    (geometry?.hingeObservationPending
      ? BOTTOM_NAVIGATION_ROOT_LAYOUT
      : layout);
  // The retained layout may outlive a transient frame, but a *new* modal may
  // borrow its opening style only with the same active native attachment.
  const heldModalPresenter =
    active &&
    geometry &&
    held &&
    held.geometry !== geometry &&
    held.geometry.attachedRailReceipt &&
    attachedWindowID &&
    held.placement.readingWindowID === attachedWindowID
      ? geometry
      : undefined;
  const publishedLayout = useMemo(() => {
    if (!heldModalPresenter || placement.placement !== 'right')
      return placement;
    const published = { ...placement, heldModalPresenter };
    const painted = held?.geometry;
    if (
      painted &&
      (heldModalPresenter.attachedRailReceipt === undefined ||
        heldModalPresenter.attachedRailReceipt === painted.attachedRailReceipt)
    ) {
      paintedRailReadings.set(published, painted);
    }
    return published;
  }, [held?.geometry, heldModalPresenter, placement]);
  // A newly attached window may retain the painted rail, but cannot borrow
  // another window's proof that the current keyboard does not cover it.
  const keyboardGeometry =
    held && held.placement.readingWindowID === readingWindowID
      ? held.geometry
      : geometry;
  return {
    layout: publishedLayout,
    keyboardClear: keyboardOutsideNavigationRail(keyboardGeometry) === true,
  };
}
