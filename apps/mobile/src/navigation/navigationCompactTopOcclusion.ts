import { topActionOffset } from '../layout/floatingTopActionGeometry';
import {
  floatingSettingsGap,
  floatingSettingsTarget,
  floatingSettingsTrailingGutter,
} from './NavigationTopChrome';
import type {
  NavigationGeometryRect,
  NavigationGeometrySnapshot,
} from './navigationGeometry';

/** Seek laterally in the admitted safe/rail lane, not down into the title. */
export function floatingSettingsOffset(
  lane: NavigationGeometryRect,
  geometry: NavigationGeometrySnapshot,
  gearTop: number = floatingSettingsGap,
) {
  return topActionOffset(
    lane.x + lane.width - floatingSettingsTrailingGutter,
    lane.x + floatingSettingsGap,
    lane.y + gearTop,
    floatingSettingsTarget,
    geometry.reservedRegions
      .filter(region => region.kind === 'occlusion' && region.isActive)
      .map(region => region.frame),
  );
}

/** The run beside Settings also stays off a fold, which Settings never meets. */
export function floatingActionsOffset(
  lane: NavigationGeometryRect,
  geometry: NavigationGeometrySnapshot,
  top: number,
  width: number,
  settingsReserve: number,
) {
  return topActionOffset(
    lane.x + lane.width - floatingSettingsTrailingGutter - settingsReserve,
    lane.x + floatingSettingsGap,
    lane.y + top,
    width,
    geometry.reservedRegions
      .filter(region => region.isActive)
      .map(region => region.frame),
  );
}
