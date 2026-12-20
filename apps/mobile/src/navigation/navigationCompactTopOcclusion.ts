import { I18nManager } from 'react-native';
import {
  floatingSettingsGap,
  floatingSettingsTarget,
  floatingSettingsTrailingGutter,
} from './NavigationTopChrome';
import {
  fitRegisteredHeaderActionRow,
  type RegisteredHeaderLane,
} from './navigationRegisteredHeaderLane';
import type {
  NavigationGeometryRect,
  NavigationGeometrySnapshot,
} from './navigationGeometry';

export function fitHostedActions(
  lane: NavigationGeometryRect,
  geometry: NavigationGeometrySnapshot,
  receipt: RegisteredHeaderLane,
  count: number,
  settings: boolean,
) {
  const titleCenter =
    receipt.band.y + receipt.title.y + receipt.title.height / 2;
  const gap = floatingSettingsGap;
  const target = floatingSettingsTarget;
  const obstacles = geometry.reservedRegions
    .filter(region => region.isActive)
    .map(region => region.frame);
  if (geometry.dockedKeyboardFrame)
    obstacles.push(geometry.dockedKeyboardFrame);
  return fitRegisteredHeaderActionRow({
    lane,
    receipt,
    count,
    target,
    gap,
    obstacles,
    gutter: floatingSettingsTrailingGutter,
    gearClearance: settings
      ? target +
        gap +
        Math.max(
          floatingSettingsOffset(lane, geometry),
          floatingSettingsOffset(
            lane,
            geometry,
            Math.max(0, titleCenter - target / 2),
          ),
        )
      : 0,
    rtl: I18nManager.isRTL,
  });
}

/** Advance only past active window occlusions that intersect this actual top strip. */
export function compactTopExtra(
  lane: NavigationGeometryRect,
  height: number,
  geometry: NavigationGeometrySnapshot,
) {
  if (!height) return 0;
  let start = lane.y;
  const regions = geometry.reservedRegions
    .filter(
      ({ kind, isActive, frame }) =>
        kind === 'occlusion' &&
        isActive &&
        frame.x < lane.x + lane.width &&
        frame.x + frame.width > lane.x,
    )
    .sort((a, b) => a.frame.y - b.frame.y);
  for (const { frame } of regions) {
    if (frame.y < start + height && frame.y + frame.height > start)
      start = frame.y + frame.height;
  }
  return start - lane.y;
}
/** Seek laterally in the admitted safe/rail lane, not down into the title. */
export function floatingSettingsOffset(
  lane: NavigationGeometryRect,
  geometry: NavigationGeometrySnapshot,
  gearTop: number = floatingSettingsGap,
) {
  const gap = floatingSettingsGap;
  const right = lane.x + lane.width - floatingSettingsTrailingGutter;
  const top = lane.y + gearTop;
  let edge = right;
  for (const { frame } of geometry.reservedRegions
    .filter(r => r.kind === 'occlusion' && r.isActive)
    .sort((a, b) => b.frame.x - a.frame.x)) {
    if (
      frame.y < top + floatingSettingsTarget &&
      frame.y + frame.height > top &&
      frame.x < edge &&
      frame.x + frame.width > edge - floatingSettingsTarget
    ) {
      edge = frame.x - gap;
    }
  }
  return Math.min(
    Math.max(0, right - lane.x - gap - floatingSettingsTarget),
    right - edge,
  );
}
