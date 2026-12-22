import {
  createNavigationGeometrySnapshot,
  type NavigationGeometrySnapshot,
} from './navigationGeometry';
import { sameFrame } from './navigationViewportMeasurement';
import { sameOptionalFrame } from './retainedSidebarContraction';

/**
 * While a system sheet covers this window, UIKit can report different status and
 * camera regions for the page underneath. Those readings describe the sheet, not
 * a new place for the page's controls, so keep the regions and insets measured
 * before it opened. The native sensor reports when the sheet is really gone; no
 * timer is involved.
 *
 * Returns the reference itself when nothing under the sheet changed, a corrected
 * snapshot when only the app's own keyboard or native attachment changed, and
 * undefined when the window really changed and the new reading must apply.
 */
export function geometryUnderSystemSheet(
  reference: NavigationGeometrySnapshot | null,
  incoming: NavigationGeometrySnapshot | null,
  attached: boolean,
): NavigationGeometrySnapshot | null | undefined {
  if (!reference || !incoming || hasWindowChanged(reference, incoming)) return;
  // A keyboard opened inside the sheet does not belong to the page below it. The
  // page's own keyboard may still leave when the sheet takes over.
  const dockedKeyboardFrame =
    reference.dockedKeyboardFrame && incoming.dockedKeyboardFrame;
  if (
    attached &&
    sameOptionalFrame(reference.dockedKeyboardFrame, dockedKeyboardFrame)
  )
    return reference;
  return createNavigationGeometrySnapshot({
    ...incoming,
    viewportBounds: reference.viewportBounds,
    safeAreaInsets: reference.safeAreaInsets,
    reservedRegions: reference.reservedRegions,
    systemTopBarFrame: reference.systemTopBarFrame,
    dockedKeyboardFrame,
  });
}

/** Rotation, folding, resizing or moving to the other half of a split window.
 * The viewport is excluded: a sheet may scale the view that presented it. */
function hasWindowChanged(
  reference: NavigationGeometrySnapshot,
  incoming: NavigationGeometrySnapshot,
): boolean {
  const divisions = (geometry: NavigationGeometrySnapshot) =>
    geometry.reservedRegions.filter(({ kind }) => kind === 'division');
  const before = divisions(reference);
  const after = divisions(incoming);
  return (
    !sameFrame(reference.windowBounds, incoming.windowBounds) ||
    reference.safeAreaInsets.left !== incoming.safeAreaInsets.left ||
    reference.safeAreaInsets.right !== incoming.safeAreaInsets.right ||
    reference.reservedRegionsSupported !== incoming.reservedRegionsSupported ||
    (!incoming.hingeObservationPending &&
      reference.hasHinge !== incoming.hasHinge) ||
    before.length !== after.length ||
    before.some(
      (region, index) =>
        region.isActive !== after[index]!.isActive ||
        !sameFrame(region.frame, after[index]!.frame),
    )
  );
}
