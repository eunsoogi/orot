import {
  occupiedAttachedShortNavigationEdge,
  observedNavigationSide,
} from '../navigation/navigationDuoGeometry';
import type { NavigationGeometrySnapshot } from '../navigation/navigationGeometry';

type ModalObservation = {
  readonly geometry: NavigationGeometrySnapshot | null;
  readonly readingWindowID?: string;
  readonly attachedWindowID?: string;
  readonly presentationDetached?: true;
};

/** A contained viewport can own a compact target while an outer edge stays
 * physical. Preserving editors need explicit proof of a disjoint live edge. */
export function admitContainedModalClose(
  {
    geometry,
    readingWindowID,
    attachedWindowID,
    presentationDetached,
  }: ModalObservation,
  preserving: boolean,
  allowProvenContainment: boolean,
): boolean {
  const viewport = geometry?.viewportBounds;
  if (
    !geometry ||
    !viewport ||
    geometry.hingeObservationPending ||
    presentationDetached ||
    viewport.width + 1 >= geometry.windowBounds.width ||
    viewport.x < geometry.windowBounds.x - 1 ||
    viewport.x + viewport.width >
      geometry.windowBounds.x + geometry.windowBounds.width + 1
  )
    return false;
  const axis =
    observedNavigationSide(geometry) ??
    occupiedAttachedShortNavigationEdge(geometry);
  const contour = geometry.navigationFrame;
  const disjoint =
    axis &&
    contour &&
    (viewport.x >= contour.x + contour.width ||
      viewport.x + viewport.width <= contour.x);
  return preserving
    ? Boolean(
        allowProvenContainment &&
        disjoint &&
        geometry.attachedRailReceipt &&
        viewport.y >= geometry.windowBounds.y - 1 &&
        viewport.y + viewport.height <=
          geometry.windowBounds.y + geometry.windowBounds.height + 1 &&
        attachedWindowID &&
        readingWindowID === attachedWindowID,
      )
    : !axis || Boolean(disjoint);
}
