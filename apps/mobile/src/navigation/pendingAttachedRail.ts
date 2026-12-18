import type { NavigationGeometrySnapshot } from './navigationGeometry';

const same = (a: object | undefined, b: object | undefined) =>
  a === b ||
  (a !== undefined &&
    b !== undefined &&
    Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([key, value]) => Reflect.get(b, key) === value));

/** Preserve placement through unresolved readings from this viewport. A
 * different side, dimensions or exclusion is positive layout evidence. */
export function pendingAttachedRail(
  committed: NavigationGeometrySnapshot | undefined,
  incoming: NavigationGeometrySnapshot | null,
  lateralKeyboardProved = false,
) {
  return (
    committed?.hasHinge === true &&
    committed.hingeObservationPending !== true &&
    incoming !== null &&
    incoming.hasHinge !== false &&
    // UIKit can know the hinge while momentarily omitting the mounted frame.
    (incoming.hingeObservationPending === true ||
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
    same(incoming.viewportBounds, committed.viewportBounds) &&
    (incoming.navigationFrame === undefined ||
      same(incoming.navigationFrame, committed.navigationFrame)) &&
    same(incoming.safeAreaInsets, committed.safeAreaInsets) &&
    (lateralKeyboardProved ||
      same(incoming.dockedKeyboardFrame, committed.dockedKeyboardFrame)) &&
    same(incoming.systemTopBarFrame, committed.systemTopBarFrame)
  );
}

/** UIKit uses these UUIDs only to identify mounted geometry observations. */
export function isAttachedRailReceipt(value: unknown): boolean {
  return (
    value === undefined ||
    (typeof value === 'string' &&
      /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(value))
  );
}
