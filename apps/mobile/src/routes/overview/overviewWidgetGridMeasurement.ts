import type { ComponentRef } from 'react';
import { I18nManager, type View } from 'react-native';
import type { useNavigationRouteScrollPosition } from '../../navigation/NavigationRouteScrollView';
import {
  pickOverviewWidgetInsertion,
  type overviewWidgetInsertionSlots,
} from './overviewWidgetInsertionSlots';
import type { RouteScrollViewport } from '../../navigation/navigationRouteScrollViewport';

/** The React ref resolves to the measured native host, not the View component. */
export type OverviewWidgetGridHost = ComponentRef<typeof View>;
export function measureOverviewWidgetGrid(
  grid: OverviewWidgetGridHost | null,
  callback: Parameters<OverviewWidgetGridHost['measure']>[0],
) {
  grid?.measure(callback);
}

export function allowsOverviewDrop(
  point: { x: number; y: number },
  viewport?: { x: number; y: number; width: number; height: number } | null,
) {
  return (
    !viewport ||
    (point.x >= viewport.x &&
      point.x <= viewport.x + viewport.width &&
      point.y >= viewport.y &&
      point.y <= viewport.y + viewport.height)
  );
}

export function sameOverviewViewport(
  a: RouteScrollViewport | null | undefined,
  b: RouteScrollViewport | null | undefined,
) {
  return (
    a === b ||
    Boolean(
      a &&
      b &&
      a.content === b.content &&
      a.x === b.x &&
      a.y === b.y &&
      a.width === b.width &&
      a.height === b.height,
    )
  );
}

export function overviewDropTarget(
  drag: {
    from: number;
    viewport?: RouteScrollViewport;
    slots: ReturnType<typeof overviewWidgetInsertionSlots>;
    frame?: { x: number; y: number; height: number; offset: number };
    target?: number;
  },
  point: { x: number; y: number },
  width: number,
  scroll: ReturnType<typeof useNavigationRouteScrollPosition>,
) {
  const frame = drag.frame;
  const viewport = scroll?.readViewport() ?? undefined;
  if (
    !frame ||
    !sameOverviewViewport(viewport, drag.viewport) ||
    !allowsOverviewDrop(point, viewport)
  )
    return;
  const x = point.x - frame.x;
  const offset = (viewport?.offset ?? frame.offset) - frame.offset;
  return pickOverviewWidgetInsertion(
    drag.slots,
    { x: I18nManager.isRTL ? width - x : x, y: point.y - frame.y + offset },
    { width, height: frame.height },
    drag.target ?? drag.from,
  );
}
