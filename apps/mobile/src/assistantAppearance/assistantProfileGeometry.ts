import type { NavigationContentFrame } from '../navigation/navigationContentFrame';
import { appSpacing } from '../layout/appSpacing';

/** The centered header never paints wider than this bound in any profile lane. */
export const assistantProfileMaximumWidth = 280;

export const assistantProfileArtworkSize = 64;
export const assistantProfileHorizontalInset = appSpacing.lg;
export const assistantProfileMinimumWidth =
  assistantProfileArtworkSize + 2 * assistantProfileHorizontalInset;
export const assistantProfileMinimumHeight = 100;

/** Below the gear, use as much centered width as the remaining native top
 * occlusions allow. Only move down farther if an occlusion would cut the
 * intrinsic artwork/touch lane itself. The body and gear keep their owners. */
export function centeredProfileBelowGear(
  frame: NavigationContentFrame | null,
  width: number,
  top: number,
  lift: number,
) {
  if (!frame) return { top, width };
  // The full-width shared profile and its reply use this exact body midpoint.
  const body = frame.availableContentFrame;
  const axis = body.x + body.width / 2;
  const floor = Math.min(width, assistantProfileMinimumWidth) / 2;
  const relevant = profileOcclusions(frame, axis, width);
  let position = body.y + top;
  const overlaps = (region: (typeof relevant)[number]) =>
    region.y < position + assistantProfileMinimumHeight &&
    region.y + region.height > position - lift;
  for (const region of relevant) {
    if (
      overlaps(region) &&
      region.x < axis + floor &&
      region.x + region.width > axis - floor
    )
      position = region.y + region.height + lift + appSpacing.sm;
  }
  let half = width / 2;
  for (const region of relevant) {
    if (!overlaps(region)) continue;
    half = Math.min(
      half,
      Math.max(region.x - axis, axis - region.x - region.width),
    );
  }
  return { top: position - body.y, width: Math.max(0, 2 * half) };
}

/** Expand only the vertical safety check to the actual wrapped hit target.
 * The width and base origin are independent of any previous movement. */
export function clearMeasuredProfileOcclusion(
  frame: NavigationContentFrame | null,
  base: { top: number; width: number },
  measured: { width: number; height: number } | undefined,
  lift: number,
) {
  if (!frame || !measured || measured.width <= 0 || measured.height <= 0)
    return base.top;
  const body = frame.availableContentFrame;
  const axis = body.x + body.width / 2;
  const width = Math.min(base.width, measured.width);
  let top = body.y + base.top;
  for (const region of profileOcclusions(frame, axis, width)) {
    if (
      region.y < top + measured.height &&
      region.y + region.height > top - lift
    )
      top = region.y + region.height + lift + appSpacing.sm;
  }
  return top - body.y;
}

function profileOcclusions(
  frame: NavigationContentFrame,
  axis: number,
  width: number,
) {
  const left = axis - width / 2;
  const right = axis + width / 2;
  return frame.reservedRegions
    .filter(region => region.isActive && region.kind === 'occlusion')
    .map(region => region.frame)
    .filter(region => region.x < right && region.x + region.width > left)
    .sort((a, b) => a.y - b.y);
}
