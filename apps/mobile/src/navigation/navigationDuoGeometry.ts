import { NAVIGATION_MINIMUM_ACTION_TARGET } from './navigationLayout';
import type {
  NavigationGeometryRect,
  NavigationGeometrySnapshot,
} from './navigationGeometry';

/** Reuses native hinge evidence without inferring a device from viewport width or safe insets. */
export function navigationDuoDivisions(
  geometry: NavigationGeometrySnapshot | null,
) {
  if (!geometry?.reservedRegionsSupported) return [];
  const window = geometry.windowBounds;
  if (
    ![window.x, window.y, window.width, window.height].every(Number.isFinite) ||
    window.width <= 0 ||
    window.height <= 0
  )
    return [];
  return geometry.reservedRegions.filter(
    region =>
      region.kind === 'division' &&
      region.frame.width > 0 &&
      region.frame.height > 0 &&
      region.frame.x < window.x + window.width &&
      region.frame.x + region.frame.width > window.x &&
      region.frame.y < window.y + window.height &&
      region.frame.y + region.frame.height > window.y,
  );
}

/** Missing geometry is unknown; only observed native capability selects Duo action ownership. */
export function hasNavigationDuoGeometry(
  geometry: NavigationGeometrySnapshot | null,
): boolean {
  if (!geometry?.reservedRegionsSupported) return false;
  const window = geometry.windowBounds;
  if (
    ![window.x, window.y, window.width, window.height].every(Number.isFinite) ||
    window.width <= 0 ||
    window.height <= 0
  )
    return false;
  // A resolved UIKit observation owns identity; only older/unresolved
  // geometry without that observation may infer Duo from a real division.
  return geometry.hasHinge ?? navigationDuoDivisions(geometry).length > 0;
}

/** Startup without a native sample does not prove an ordinary phone. */
export function navigationActionPlacement(
  geometry: NavigationGeometrySnapshot | null,
) {
  return geometry &&
    !geometry.hingeObservationPending &&
    !hasNavigationDuoGeometry(geometry)
    ? 'header'
    : 'contextual';
}

/** Device identity controls Back independently. Route actions belong to an
 * admitted side rail, not to the hardware badge or viewport width. Keep
 * a contextual fallback for unresolved and unsupported landscape placements. */
export function navigationPageActionPlacement(
  geometry: NavigationGeometrySnapshot | null,
  placement: 'bottom' | 'right',
  floatWithoutRail: 'portrait-only' | 'all' = 'portrait-only',
) {
  if (
    !geometry ||
    geometry.hingeObservationPending ||
    occupiedAttachedNavigationEdge(geometry)
  )
    return 'contextual';
  if (navigationActionPlacement(geometry) === 'header') return 'header';
  const { width, height } = geometry.windowBounds;
  return placement === 'bottom' &&
    width > 0 &&
    (floatWithoutRail === 'all' || height > width)
    ? 'header'
    : 'contextual';
}

/** A native hinge identifies hardware, not an open portrait side rail. Do not
 * bootstrap a rail from width or an old bottom report without a physical seam. */
export function canResolveNavigationDuoRail(
  geometry: NavigationGeometrySnapshot,
) {
  if (!hasNavigationDuoGeometry(geometry)) return false;
  const window = geometry.windowBounds;
  if (window.width >= window.height || navigationDuoDivisions(geometry).length)
    return true;
  if (observedNavigationSide(geometry) !== undefined) return true;

  // Folded Duo can publish its physical top-right system reservation before
  // the app rail is mounted. Insets alone cannot prove that reservation.
  const { left, right } = geometry.safeAreaInsets;
  return (
    right > left &&
    geometry.reservedRegions.some(
      ({ kind, isActive, frame }) =>
        kind === 'occlusion' &&
        isActive &&
        frame.x > window.x + window.width / 2 &&
        frame.x <= window.x + window.width - right + 0.5 &&
        Math.abs(frame.x + frame.width - window.x - window.width) <= 0.5 &&
        Math.abs(frame.y - window.y) <= 0.5 &&
        frame.height > frame.width &&
        frame.height < window.height,
    )
  );
}

function measuredLateralNavigationEdge(geometry: NavigationGeometrySnapshot) {
  const window = geometry.windowBounds;
  const side = geometry.navigationSide;
  const frame = geometry.navigationFrame;
  if ((side !== 'left' && side !== 'right') || !frame) return;
  const gap =
    side === 'left'
      ? frame.x - window.x
      : window.x + window.width - frame.x - frame.width;
  return frame.width > 0 &&
    frame.width <= 72 &&
    frame.height > 0 &&
    frame.y >= window.y - 1 &&
    frame.y + frame.height <= window.y + window.height + 1 &&
    gap >= -1 &&
    gap <= Math.max(72, geometry.safeAreaInsets[side])
    ? side
    : undefined;
}

export function observedNavigationSide(geometry: NavigationGeometrySnapshot) {
  const frame = geometry.navigationFrame;
  if (!frame) return;
  if (frame.height > frame.width)
    return measuredLateralNavigationEdge(geometry);
  // Unlike a decorative first short contour, a native pager is already
  // installed from an admitted physical axis and positively attached here.
  return geometry.attachedRailIsPaged === true &&
    frame.width >= NAVIGATION_MINIMUM_ACTION_TARGET &&
    frame.height >= NAVIGATION_MINIMUM_ACTION_TARGET
    ? occupiedAttachedNavigationEdge(geometry)
    : undefined;
}

function encloses(
  outer: NavigationGeometryRect,
  inner: NavigationGeometryRect,
) {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

/** A first short native contour proves only that the lateral edge is occupied.
 * It cannot authorize a menu or button without an independently admitted axis. */
export function observedAttachedShortNavigationEdge(
  geometry: NavigationGeometrySnapshot,
) {
  return geometry.hasHinge === true
    ? occupiedAttachedShortNavigationEdge(geometry)
    : undefined;
}

/** A current physical contour can forbid moving an action to the header
 * even when the independently delivered hinge reading is false. This is
 * not a measured rail axis or permission to install any action. */
export function occupiedAttachedShortNavigationEdge(
  geometry: NavigationGeometrySnapshot,
) {
  const frame = geometry.navigationFrame;
  return frame && frame.height <= frame.width
    ? occupiedAttachedNavigationEdge(geometry)
    : undefined;
}

/** This proves physical occupancy, not a new side-action owner. */
export function occupiedAttachedNavigationEdge(
  geometry: NavigationGeometrySnapshot,
) {
  const frame = geometry.navigationFrame;
  const viewport = geometry.viewportBounds;
  if (
    !geometry.reservedRegionsSupported ||
    geometry.hingeObservationPending ||
    !geometry.attachedRailReceipt ||
    !frame ||
    !viewport ||
    geometry.navigationWidth !== frame.width ||
    !encloses(geometry.windowBounds, frame) ||
    !encloses(viewport, frame)
  )
    return;
  return measuredLateralNavigationEdge(geometry);
}
