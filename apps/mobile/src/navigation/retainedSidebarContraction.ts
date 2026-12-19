import { NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT } from './navigationRootLayout';
import type {
  NavigationGeometryRect,
  NavigationGeometrySnapshot,
} from './navigationGeometry';
import { pendingAttachedRail } from './pendingAttachedRail';
import { sameFrame } from './navigationViewportMeasurement';
import {
  occupiedAttachedNavigationEdge,
  observedNavigationSide,
} from './navigationDuoGeometry';

/** A compact More host may stop reporting a frame, or UIKit may issue a new
 * receipt for a single control. The caller separately checks live UIWindow ownership. */
export function isRetainedSidebarContraction(
  settled: NavigationGeometrySnapshot,
  incoming: NavigationGeometrySnapshot,
): boolean {
  const previous = settled.navigationFrame;
  const current = incoming.navigationFrame;
  const keyboard = incoming.dockedKeyboardFrame;
  const window = incoming.windowBounds;
  if (
    !settled.attachedRailReceipt ||
    incoming.hasHinge !== true ||
    !previous ||
    !keyboard ||
    keyboard.height <= 0 ||
    keyboard.width <= 0 ||
    keyboard.y <= window.y ||
    Math.abs(keyboard.y + keyboard.height - window.y - window.height) > 1 ||
    keyboard.x + keyboard.width <= previous.x ||
    keyboard.x >= previous.x + previous.width ||
    (!current && incoming.attachedRailReceipt !== undefined)
  )
    return false;
  // A reported contour must be the same axis and fully keyboard-clear. No
  // decorative singleton can bootstrap a previously unobserved rail.
  if (
    current &&
    (!incoming.attachedRailReceipt ||
      incoming.attachedRailReceipt === settled.attachedRailReceipt ||
      incoming.navigationSide !== settled.navigationSide ||
      current.width !== previous.width ||
      Math.abs(current.x - previous.x) > 0.5 ||
      current.height < NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT ||
      current.height > current.width ||
      current.y < window.y ||
      current.y + current.height > keyboard.y + 0.5)
  )
    return false;
  return sameStableRailLane(settled, incoming);
}

/** The contour reported just before keyboard dismissal may still be mounted
 * on the next receipt. It cannot substitute a moved or unidentified control. */
export function isRestoringSidebarFromKeyboard(
  settled: NavigationGeometrySnapshot,
  contracted: NavigationGeometrySnapshot,
  incoming: NavigationGeometrySnapshot,
): boolean {
  if (incoming.dockedKeyboardFrame || incoming.hasHinge !== true) return false;
  const current = incoming.navigationFrame;
  if (!current && incoming.attachedRailReceipt !== undefined) return false;
  if (
    current &&
    (!contracted.navigationFrame ||
      !contracted.attachedRailReceipt ||
      incoming.attachedRailReceipt !== contracted.attachedRailReceipt ||
      incoming.navigationSide !== contracted.navigationSide ||
      !sameFrame(current, contracted.navigationFrame))
  )
    return false;
  return sameStableRailLane(settled, incoming);
}

function sameStableRailLane(
  settled: NavigationGeometrySnapshot,
  incoming: NavigationGeometrySnapshot,
): boolean {
  return (
    incoming.safeAreaInsets.left === settled.safeAreaInsets.left &&
    incoming.safeAreaInsets.right === settled.safeAreaInsets.right &&
    pendingAttachedRail(
      settled,
      {
        ...incoming,
        navigationFrame: undefined,
        // Keyboard can adjust vertical safe insets without replacing this axis.
        // The viewport recalculates available space using the new insets.
        safeAreaInsets: settled.safeAreaInsets,
      },
      true,
    )
  );
}

/** A docked keyboard may clip the RN viewport without moving the route.
 * An unrelated resize or origin/width change still retires the old owner. */
export function isSameOrKeyboardClippedRailViewport(
  before: NavigationGeometryRect | null | undefined,
  after: NavigationGeometryRect | null | undefined,
  reading: NavigationGeometrySnapshot | null,
): boolean {
  if (!before || !after) return !before && !after;
  if (
    before.x !== after.x ||
    before.y !== after.y ||
    before.width !== after.width
  )
    return false;
  if (before.height === after.height) return true;
  const keyboard = reading?.dockedKeyboardFrame;
  const origin = reading?.viewportBounds?.y ?? reading?.windowBounds.y;
  return (
    origin !== undefined &&
    keyboard !== undefined &&
    after.height < before.height &&
    Math.abs(origin + after.y + after.height - keyboard.y) <= 1
  );
}

/** The old mounted view must still report exactly its own tall footprint.
 * A conflicting hinge reading does not reclassify the device or admit a new rail. */
export function isUnchangedAttachedTallRail(
  previous: NavigationGeometrySnapshot,
  current: NavigationGeometrySnapshot,
): boolean {
  return (
    previous.hasHinge === true &&
    current.hasHinge === false &&
    sameAttachedTallRailFootprint(previous, current)
  );
}

/** Exact physical equivalence for a live receipt, independent of hinge identity. */
export function sameAttachedTallRailFootprint(
  previous: NavigationGeometrySnapshot,
  current: NavigationGeometrySnapshot,
): boolean {
  const side = observedNavigationSide(current);
  const footprint = observedNavigationSide(previous);
  return Boolean(
    !previous.dockedKeyboardFrame &&
    !current.dockedKeyboardFrame &&
    side &&
    side === footprint &&
    occupiedAttachedNavigationEdge(current) === side &&
    previous.attachedRailReceipt === current.attachedRailReceipt &&
    previous.navigationFrame &&
    current.navigationFrame &&
    sameFrame(previous.navigationFrame, current.navigationFrame) &&
    sameFrame(previous.windowBounds, current.windowBounds) &&
    previous.viewportBounds &&
    current.viewportBounds &&
    sameFrame(previous.viewportBounds, current.viewportBounds) &&
    sameFrame(previous.safeAreaFrame, current.safeAreaFrame) &&
    sameOptionalFrame(previous.systemTopBarFrame, current.systemTopBarFrame) &&
    previous.usableRegions.length === current.usableRegions.length &&
    previous.usableRegions.every((region, index) =>
      sameFrame(region, current.usableRegions[index]),
    ) &&
    previous.reservedRegions.length === current.reservedRegions.length &&
    previous.reservedRegions.every((region, index) => {
      const next = current.reservedRegions[index];
      return (
        region.id === next.id &&
        region.kind === next.kind &&
        region.isActive === next.isActive &&
        sameFrame(region.frame, next.frame) &&
        region.margins.top === next.margins.top &&
        region.margins.right === next.margins.right &&
        region.margins.bottom === next.margins.bottom &&
        region.margins.left === next.margins.left
      );
    }),
  );
}

export function sameOptionalFrame(
  previous: NavigationGeometryRect | null | undefined,
  current: NavigationGeometryRect | null | undefined,
): boolean {
  return (
    previous === current ||
    Boolean(previous && current && sameFrame(previous, current))
  );
}
