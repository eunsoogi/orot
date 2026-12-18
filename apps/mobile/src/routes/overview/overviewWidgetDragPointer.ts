import {
  matchesOverviewRenderedMarker,
  overviewDropTarget,
  sameOverviewDragOrigin,
  type OverviewDragGeometry,
} from './overviewWidgetGridMeasurement';

type Point = { readonly x: number; readonly y: number };
type Pointer = {
  readonly grab: Point;
  point: Point;
  hasTravel: boolean;
  homeRetired: boolean;
};
type Drag = Pointer & Parameters<typeof overviewDropTarget>[0];
const activationDistance = 8;

function travel(start: Point, point: Point) {
  return Math.hypot(point.x - start.x, point.y - start.y);
}

/** A real geometry-only scroll moves the native grid and its content together.
 * A fractional read of just one frame is not a new scroll epoch. */
function physicalScroll(
  origin: OverviewDragGeometry,
  sample: OverviewDragGeometry,
) {
  const before = origin.edgeContent;
  const current = sample.edgeContent;
  if (!before || !current) return false;
  const contentShift = Math.sign(current.y - before.y);
  return (
    contentShift !== 0 &&
    contentShift === Math.sign(sample.frame.y - origin.frame.y)
  );
}

function contentLaneChanged(
  origin: OverviewDragGeometry,
  sample: OverviewDragGeometry,
) {
  const before = origin.edgeContent;
  const current = sample.edgeContent;
  return (
    !!before &&
    !!current &&
    (Math.abs(current.x - before.x) >= 1 ||
      Math.abs(current.width - before.width) >= 1)
  );
}

/** A matching native layout can still be entirely behind the scroll clip. */
function overviewMarkerHasVisibleExtent({
  renderedMarker: marker,
  frame,
  viewport,
}: OverviewDragGeometry) {
  if (!marker) return false;
  const clip = viewport ?? frame;
  return (
    Math.max(clip.x, marker.x) <
      Math.min(clip.x + clip.width, marker.x + marker.width) &&
    Math.max(clip.y, marker.y) <
      Math.min(clip.y + clip.height, marker.y + marker.height)
  );
}

export const overviewDragPointer = {
  start(x: number, y: number): Pointer {
    const grab = { x, y };
    return { grab, point: grab, hasTravel: false, homeRetired: false };
  },
  move(owner: Pointer, x: number, y: number) {
    const point = { x, y };
    owner.point = point;
    const distance = travel(owner.grab, point);
    if (Number.isFinite(distance) && distance >= activationDistance)
      owner.hasTravel = true;
  },
  observeHome(owner: Drag, sample: OverviewDragGeometry) {
    // Retire the grab coordinate after an observed scroll or layout change,
    // even if a later viewport reading returns to the same screen location.
    const { origin } = owner;
    if (
      !sameOverviewDragOrigin(origin, sample) ||
      origin.viewport?.offset !== sample.viewport?.offset ||
      physicalScroll(origin, sample) ||
      contentLaneChanged(origin, sample)
    )
      owner.homeRetired = true;
  },
  dropTarget(
    owner: Drag,
    width: number,
    sample: OverviewDragGeometry,
    releasing = false,
  ) {
    // Near the same grip, the card itself owns the drop. Nearest slot center
    // can choose another card when two packed rows have different heights.
    const admitted = overviewDropTarget(owner, owner.point, width, sample);
    const target =
      admitted !== undefined &&
      !owner.homeRetired &&
      travel(owner.grab, owner.point) < activationDistance
        ? owner.from
        : admitted;
    if (!releasing) return target;
    // Final touch coordinates may coalesce past the most recent painted slot.
    const slot =
      target !== undefined && target === owner.target
        ? owner.slots[target]
        : undefined;
    return slot &&
      matchesOverviewRenderedMarker(slot, width, sample) &&
      overviewMarkerHasVisibleExtent(sample)
      ? slot.slot
      : undefined;
  },
  release(owner: { raf?: number; releaseScroll?: () => void } | null) {
    if (owner?.raf !== undefined) cancelAnimationFrame(owner.raf);
    owner?.releaseScroll?.();
  },
};
