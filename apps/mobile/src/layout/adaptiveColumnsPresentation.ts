import type { NavigationGeometrySnapshot } from '../navigation/navigationGeometry';
import type { NavigationOcclusion } from '../navigation/navigationLayout';
import type {
  AdaptiveColumnsInput,
  AdaptiveColumnsPlan,
} from './adaptiveColumnsPlan';

/** Collect the same physical host geometry before each route applies its own occlusion policy. */
export function adaptiveColumnsGeometry(
  width: number,
  fontScale: number,
  occlusion: NavigationOcclusion,
  geometry: NavigationGeometrySnapshot | null,
  measuredBounds: AdaptiveColumnsInput['measuredBounds'],
): Omit<AdaptiveColumnsInput, 'hasSecondary'> {
  return {
    windowWidth: width,
    fontScale,
    systemInsets: occlusion.systemInsets,
    viewportInsets: occlusion.viewportInsets,
    measuredBounds,
    safeAreaFrame: geometry?.safeAreaFrame,
    usableRegions: geometry?.usableRegions,
    hasNativeDivision: geometry?.reservedRegions.some(
      region => region.isActive && region.kind === 'division',
    ),
  };
}

/** Keep a stable panel's minimum dimensions while the hosting layout changes axis. */
export function adaptiveColumnPanelStyle(
  columns: AdaptiveColumnsPlan['columns'],
  width: number,
) {
  return {
    flexGrow: columns === 1 ? 1 : 0,
    minWidth: 0,
    minHeight: 0,
    width,
  };
}

/** Keep the previous object's identity when both physical measurements differ by less than half a point. */
export function retainMeasuredBounds(
  previous: { x: number; width: number } | null,
  x: number,
  nextWidth: number,
): { x: number; width: number } {
  return previous !== null &&
    Math.abs(previous.x - x) < 0.5 &&
    Math.abs(previous.width - nextWidth) < 0.5
    ? previous
    : { x, width: nextWidth };
}
