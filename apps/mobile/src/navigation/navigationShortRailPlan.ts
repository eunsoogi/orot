import type { NavigationGeometryRect as Rect } from './navigationGeometry';
import {
  NAVIGATION_MINIMUM_ACTION_TARGET,
  NAVIGATION_SURFACE_HEIGHT,
  ROOT_TAB_TOUCH_TARGET_HEIGHT,
} from './navigationLayout';

const right = (r: Rect) => r.x + r.width;
const bottom = (r: Rect) => r.y + r.height;
const positiveRect = (r: Rect) =>
  [r.x, r.y, r.width, r.height].every(Number.isFinite) &&
  r.width > 0 &&
  r.height > 0;

export type ScrollRailControl = {
  readonly id: string;
  readonly rootTab?: boolean;
};

/** Keep the normal 48/52pt targets unless the proven aperture requires compact
 * sizing. Every admitted page still has a complete shared 44pt hit target. */
export function measuredRailControlHeight(
  action: ScrollRailControl,
  aperture = Infinity,
) {
  return Math.min(
    action.rootTab ? ROOT_TAB_TOUCH_TARGET_HEIGHT : NAVIGATION_SURFACE_HEIGHT,
    aperture,
  );
}

export function measuredRailActionPages(
  controls: readonly ScrollRailControl[],
  height: number,
  gap: number,
): readonly (readonly string[])[] {
  if (
    !Number.isFinite(height) ||
    height < NAVIGATION_MINIMUM_ACTION_TARGET ||
    !Number.isFinite(gap) ||
    gap < 0
  )
    return [];
  const pages: string[][] = [];
  let page: string[] = [];
  let used = 0;
  for (const control of controls) {
    const size = measuredRailControlHeight(control, height);
    if (page.length && used + gap + size > height) {
      pages.push(page);
      page = [];
      used = 0;
    }
    used += size + (page.length ? gap : 0);
    page.push(control.id);
  }
  if (page.length) pages.push(page);
  return pages;
}

/** A proven side keeps its exact cross-axis. Only visible intervals of that side are candidates. */
export function measuredRailClip({
  axis,
  viewport,
  top,
  end,
  occupied,
}: {
  readonly axis: Rect;
  readonly viewport: Rect;
  readonly top: number;
  readonly end: number;
  readonly occupied: readonly Rect[];
}): Rect | undefined {
  if (
    !positiveRect(axis) ||
    !positiveRect(viewport) ||
    axis.width < NAVIGATION_MINIMUM_ACTION_TARGET ||
    ![top, end].every(Number.isFinite) ||
    axis.x < viewport.x ||
    right(axis) > right(viewport)
  )
    return;
  const first = Math.max(top, viewport.y);
  const last = Math.min(end, bottom(viewport));
  if (last <= first) return;
  let cursor = first;
  let best: Rect | undefined;
  const consider = (y: number, limit: number) => {
    if (limit > y && (best === undefined || limit - y > best.height))
      best = { x: axis.x, y, width: axis.width, height: limit - y };
  };
  for (const block of occupied
    .filter(
      r =>
        positiveRect(r) &&
        r.x < right(axis) &&
        right(r) > axis.x &&
        r.y < last &&
        bottom(r) > first,
    )
    .sort((a, b) => a.y - b.y)) {
    consider(cursor, Math.min(block.y, last));
    cursor = Math.max(cursor, bottom(block));
  }
  consider(cursor, last);
  return best;
}

/** Every page uses the same proven physical lane and contains complete targets.
 * A short aperture changes how the actions are reached, not their owner. */
export function navigationShortRailPlan(
  input: Parameters<typeof measuredRailClip>[0] & {
    readonly controls: readonly ScrollRailControl[];
    readonly gap: number;
  },
) {
  const clip = measuredRailClip(input);
  if (!clip) return;
  const pages = measuredRailActionPages(input.controls, clip.height, input.gap);
  return pages.length ? { clip, pages } : undefined;
}

/** Match UIKit's window-to-host conversion. No descendant can be hit outside its real host. */
export function measuredRailClipInHost(
  clip: Rect,
  host: Rect,
): Rect | undefined {
  if (
    !positiveRect(clip) ||
    !positiveRect(host) ||
    clip.x < host.x ||
    clip.y < host.y ||
    right(clip) > right(host) ||
    bottom(clip) > bottom(host)
  )
    return;
  return { ...clip, x: clip.x - host.x, y: clip.y - host.y };
}
