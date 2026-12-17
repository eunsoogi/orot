import type { NavigationGeometrySnapshot } from './navigationGeometry';

const same = (a: object | undefined, b: object | undefined) =>
  a === b ||
  (a !== undefined &&
    b !== undefined &&
    Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([key, value]) => Reflect.get(b, key) === value));

/** Admission for an inert presentation only. The second pending measurement
 * must await a fresh authoritative hinge read rather than reusing again. */
export function pendingAttachedRail(
  committed: NavigationGeometrySnapshot | undefined,
  incoming: NavigationGeometrySnapshot | null,
  pendingAlreadyUsed: boolean,
) {
  return !pendingAlreadyUsed &&
    committed?.hasHinge === true &&
    committed.hingeObservationPending !== true &&
    incoming?.hingeObservationPending === true &&
    incoming.hasHinge !== false &&
    incoming.reservedRegionsSupported === committed.reservedRegionsSupported &&
    incoming.navigationWidth === committed.navigationWidth &&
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
    committed.attachedRailReceipt !== undefined &&
    incoming.attachedRailReceipt === committed.attachedRailReceipt &&
    (committed.navigationSide === 'left' ||
      committed.navigationSide === 'right') &&
    incoming.navigationSide === committed.navigationSide &&
    incoming.navigationFrame !== undefined &&
    same(incoming.windowBounds, committed.windowBounds) &&
    same(incoming.viewportBounds, committed.viewportBounds) &&
    same(incoming.navigationFrame, committed.navigationFrame) &&
    same(incoming.safeAreaInsets, committed.safeAreaInsets) &&
    same(incoming.dockedKeyboardFrame, committed.dockedKeyboardFrame) &&
    same(incoming.systemTopBarFrame, committed.systemTopBarFrame)
    ? ({ side: committed.navigationSide, disabled: true } as const)
    : undefined;
}

/** UIKit encodes these as opaque UUIDs; malformed input cannot acquire authority. */
export function isAttachedRailReceipt(value: unknown): boolean {
  return (
    value === undefined ||
    (typeof value === 'string' &&
      /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(value))
  );
}
