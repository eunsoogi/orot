import type { ComponentRef } from 'react';
import type { ScrollView, View } from 'react-native';
import type { NavigationGeometryRect } from './navigationGeometry';

export interface RouteScrollViewport extends NavigationGeometryRect {
  readonly content: ComponentRef<typeof View>;
  readonly offset: number;
}

/** Pairs Fabric's synchronous physical host measurement with this route's
 * scroll offset. If no current mounted geometry is returned, do not anchor. */
export function readRouteScrollViewport(
  host: ComponentRef<typeof ScrollView> | null,
  offset: number,
): RouteScrollViewport | null {
  const content = host?.getInnerViewRef();
  if (!content || !Number.isFinite(offset)) return null;
  const sample: { frame?: NavigationGeometryRect } = {};
  host?.getNativeScrollRef()?.measureInWindow((x, y, width, height) => {
    if ([x, y, width, height].every(Number.isFinite) && width > 0 && height > 0)
      sample.frame = { x, y, width, height };
  });
  return sample.frame ? { content, offset, ...sample.frame } : null;
}
