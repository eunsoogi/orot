import type { EdgeInsets } from 'react-native-safe-area-context';
import { useMemo, useState } from 'react';
import type { NavigationGeometryRect } from './navigationGeometry';
import {
  measureNavigationBottomOcclusion,
  measureNavigationSafeBottom,
  resolveNavigationOcclusion,
} from './navigationLayout';
import type { NavigationRootLayout } from './navigationRootLayout';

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

/** Compute content and scroll edges once from the same viewport and overlay frames. */
export function navigationViewportOcclusion({
  layout,
  visibleSide,
  consumed,
  safeAreaInsets,
  contentFrame,
  actionFrame,
  viewport,
  available,
  safeArea,
}: {
  layout: NavigationRootLayout;
  visibleSide: 'bottom' | 'left' | 'right';
  consumed: EdgeInsets | null;
  safeAreaInsets: EdgeInsets | null;
  contentFrame: NavigationGeometryRect | null;
  actionFrame: NavigationGeometryRect | null;
  viewport: NavigationGeometryRect | undefined;
  available: NavigationGeometryRect | undefined;
  safeArea: NavigationGeometryRect | undefined;
}) {
  const occlusionInput = {
    placement:
      visibleSide === 'bottom' ? ('bottom' as const) : ('right' as const),
    reservedRightWidth:
      consumed?.right ??
      (layout.placement === 'right' ? layout.reservedRightWidth : 0),
    reservedLeftWidth: consumed?.left ?? 0,
    systemBottomInset: consumed?.bottom ?? 0,
    systemInsets: {
      top: safeAreaInsets?.top ?? 0,
      right: safeAreaInsets?.right ?? 0,
      bottom: safeAreaInsets?.bottom ?? 0,
      left: safeAreaInsets?.left ?? 0,
    },
  };
  const viewportOcclusion = resolveNavigationOcclusion({
    ...occlusionInput,
    measuredBottomActionOcclusion: null,
  });
  const measuredBottomActionOcclusion =
    contentFrame && actionFrame
      ? measureNavigationBottomOcclusion(
          contentFrame,
          actionFrame,
          consumed ? 0 : viewportOcclusion.viewportInsets.bottom,
        )
      : null;
  const resolvedOcclusion = resolveNavigationOcclusion({
    ...occlusionInput,
    measuredBottomActionOcclusion,
  });
  // Share one bottom edge without clipping items above the keyboard.
  const scrollSafeBottom = measureNavigationSafeBottom(viewport, safeArea) ?? 0;
  return {
    ...resolvedOcclusion,
    contentBottomSafeInset: measureNavigationSafeBottom(available, safeArea),
    scrollContentInsets: {
      ...resolvedOcclusion.scrollContentInsets,
      bottom: Math.max(
        resolvedOcclusion.scrollContentInsets.bottom,
        scrollSafeBottom,
      ),
    },
  };
}
