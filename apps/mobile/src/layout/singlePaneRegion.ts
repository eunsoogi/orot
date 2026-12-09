import type { NavigationGeometryRect } from '../navigation/navigationGeometry';

/** Native frames land on fractional points; closer edges and sizes count as equal. */
export const REGION_EDGE_TOLERANCE = 0.5;

const same = (a: number, b: number) => Math.abs(a - b) <= REGION_EDGE_TOLERANCE;

/** Stacked panes closer than one row in height count as the same size. */
export const STACKED_PANE_SAME_HEIGHT = 44;
/** Stacked panes within this share of the larger area count as the same size. */
export const STACKED_PANE_SAME_ROOM = 0.1;

/**
 * Single-panel order for a spanned posture: the region with clearly more room
 * (width × height, safe area excluded), then the left one, then the top one.
 * Side-by-side regions share one height, so this keeps the widest. Stacked
 * panes of one width move off the top pane only when the other is both a row
 * (44pt) taller and 10% larger: a deeper status-bar inset alone must not send
 * a tabletop posture to the bottom pane, where the keyboard rises.
 */
export function compareSinglePaneRegions(
  a: NavigationGeometryRect,
  b: NavigationGeometryRect,
): number {
  const aRoom = a.width * a.height;
  const bRoom = b.width * b.height;
  const room = bRoom - aRoom;
  const stackedSameSize =
    same(a.width, b.width) &&
    (Math.abs(a.height - b.height) < STACKED_PANE_SAME_HEIGHT ||
      Math.abs(room) < Math.max(aRoom, bRoom) * STACKED_PANE_SAME_ROOM);
  if (!stackedSameSize && room !== 0) return room;
  return (same(a.x, b.x) ? 0 : a.x - b.x) || a.y - b.y;
}

/** The one region a single-panel layout keeps, or undefined when none exists. */
export function singlePaneRegion(
  regions: readonly NavigationGeometryRect[],
): NavigationGeometryRect | undefined {
  return regions.slice().sort(compareSinglePaneRegions)[0];
}
