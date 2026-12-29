import type { NavigationGeometrySnapshot } from './navigationGeometry';

const same = (a: object | undefined, b: object | undefined) =>
  a === b ||
  (a !== undefined &&
    b !== undefined &&
    Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([key, value]) => Reflect.get(b, key) === value));

/** The viewport admits proven lateral keyboard motion. A modal can also
 * verify an attached short axis or a keyboard-bounded vertical reflow. */
export type PendingRailKeyboardContinuity =
  | boolean
  | 'modal-keyboard-reflow'
  | 'modal-confirmed-short-axis'
  | 'modal-keyboard-release';

/** Preserve placement through unresolved readings from this viewport. A
 * different side, dimensions or exclusion is positive layout evidence. */
export function pendingAttachedRail(
  committed: NavigationGeometrySnapshot | undefined,
  incoming: NavigationGeometrySnapshot | null,
  keyboardContinuity: PendingRailKeyboardContinuity = false,
) {
  const shortAxis =
    keyboardContinuity === 'modal-confirmed-short-axis' ||
    keyboardContinuity === 'modal-keyboard-release';
  const modalReflow =
    shortAxis || keyboardContinuity === 'modal-keyboard-reflow';
  return (
    committed?.hasHinge === true &&
    committed.hingeObservationPending !== true &&
    incoming !== null &&
    incoming.hasHinge !== false &&
    // UIKit can know the hinge while momentarily omitting the mounted frame.
    (shortAxis ||
      incoming.hingeObservationPending === true ||
      (incoming.hasHinge === true && incoming.navigationFrame === undefined)) &&
    incoming.reservedRegionsSupported === committed.reservedRegionsSupported &&
    (incoming.navigationWidth === undefined ||
      incoming.navigationWidth === committed.navigationWidth) &&
    incoming.reservedRegions.length === committed.reservedRegions.length &&
    incoming.reservedRegions.every((region, index) => {
      const previous = committed.reservedRegions[index];
      return (
        previous &&
        region.id === previous.id &&
        region.kind === previous.kind &&
        region.isActive === previous.isActive &&
        same(region.frame, previous.frame) &&
        same(region.margins, previous.margins)
      );
    }) &&
    (committed.navigationSide === 'left' ||
      committed.navigationSide === 'right') &&
    (incoming.navigationSide === undefined ||
      incoming.navigationSide === committed.navigationSide) &&
    same(incoming.windowBounds, committed.windowBounds) &&
    (modalReflow || same(incoming.viewportBounds, committed.viewportBounds)) &&
    (shortAxis ||
      incoming.navigationFrame === undefined ||
      same(incoming.navigationFrame, committed.navigationFrame)) &&
    (modalReflow || same(incoming.safeAreaInsets, committed.safeAreaInsets)) &&
    (keyboardContinuity ||
      same(incoming.dockedKeyboardFrame, committed.dockedKeyboardFrame)) &&
    same(incoming.systemTopBarFrame, committed.systemTopBarFrame)
  );
}

/** UIKit uses these UUIDs only to identify mounted geometry observations. */
export function isAttachedRailReceipt(
  value: unknown,
  paged?: unknown,
): boolean {
  // A native pager proof can only accompany a real attached receipt.
  if (paged !== undefined && (paged !== true || value === undefined))
    return false;
  return (
    value === undefined ||
    (typeof value === 'string' &&
      /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(value))
  );
}
