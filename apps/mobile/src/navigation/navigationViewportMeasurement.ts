import type { EdgeInsets } from 'react-native-safe-area-context';
import { useMemo, useState } from 'react';
import type { NavigationGeometryRect } from './navigationGeometry';

export function sameFrame(
  a: NavigationGeometryRect,
  b: NavigationGeometryRect,
) {
  return (
    Object.is(a.x, b.x) &&
    Object.is(a.y, b.y) &&
    Object.is(a.width, b.width) &&
    Object.is(a.height, b.height)
  );
}

export function useNavigationViewportMeasurement(
  nativeBounds: NavigationGeometryRect | undefined,
) {
  const [measurement, setMeasurement] = useState<
    [NavigationGeometryRect, symbol] | null
  >(null);
  const { x, y, width, height } = nativeBounds ?? {};
  const nativeFrame = [x, y, width, height].join(',');
  const owner = useMemo(() => Symbol(nativeFrame), [nativeFrame]);
  const viewportBounds = measurement?.[1] === owner ? measurement[0] : null;

  function measureViewport(bounds: NavigationGeometryRect) {
    if (
      bounds.width > 0 &&
      bounds.height > 0 &&
      [bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)
    ) {
      setMeasurement(previous =>
        previous?.[1] === owner && sameFrame(previous[0], bounds)
          ? previous
          : [bounds, owner],
      );
    }
  }
  return { viewportBounds, measureViewport };
}

export function navigationContentRegionStyle(
  consumed: EdgeInsets | null,
  clearance: number,
) {
  // A measured top overlay owns this exact edge. Prevent a scrolled or
  // transformed route child from painting or receiving touches beneath it.
  const clip = clearance > 0 ? { overflow: 'hidden' as const } : {};
  return consumed
    ? {
        ...clip,
        position: 'absolute' as const,
        ...consumed,
        top: consumed.top + clearance,
      }
    : { ...clip, marginTop: clearance };
}
