import type { NavigationGeometryRect } from '../navigation/navigationGeometry';

/** Native frames land on fractional points; closer edges and sizes count as equal. */
export const REGION_EDGE_TOLERANCE = 0.5;

const same = (a: number, b: number) => Math.abs(a - b) <= REGION_EDGE_TOLERANCE;

/**
 * Single-panel order for a spanned posture: the region with the most room
 * (width and height together), then the left one, then the top one. Comparing
 * area keeps a side-by-side span on its widest region, as both share one
 * height, while a horizontal fold no longer settles on a short top pane.
 */
export function compareSinglePaneRegions(
  a: NavigationGeometryRect,
  b: NavigationGeometryRect,
): number {
  if (!same(a.width, b.width) || !same(a.height, b.height)) {
    const room = b.width * b.height - a.width * a.height;
    if (room !== 0) return room;
  }
  return (same(a.x, b.x) ? 0 : a.x - b.x) || a.y - b.y;
}

/** The one region a single-panel layout keeps, or undefined when none exists. */
export function singlePaneRegion(
  regions: readonly NavigationGeometryRect[],
): NavigationGeometryRect | undefined {
  return regions.slice().sort(compareSinglePaneRegions)[0];
}
