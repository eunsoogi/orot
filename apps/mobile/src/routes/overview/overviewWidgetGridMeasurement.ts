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

type GridFrame = { x: number; y: number; width: number; height: number };

function readMeasuredFrame(
  host: OverviewWidgetGridHost | null,
  measure: typeof measureOverviewWidgetGrid,
) {
  const sample: { frame?: GridFrame } = {};
  measure(host, (_x, _y, width, height, x, y) => {
    if ([x, y, width, height].every(Number.isFinite) && width > 0 && height > 0)
      sample.frame = { x, y, width, height };
  });
  // Fabric provides this synchronously. A missing or late callback has no
  // authority and must not revive a retired gesture.
  return sample.frame;
}

/** Bind the mounted grid and native scroll content to one stable viewport
 * observation. The content frame may already reflect a native scroll before
 * its JS event arrives; anchor to that frame rather than guessing its offset. */
export function readOverviewDragGeometry(
  readGrid: () => OverviewWidgetGridHost | null,
  scroll: ReturnType<typeof useNavigationRouteScrollPosition>,
  measure: typeof measureOverviewWidgetGrid,
) {
  const host = readGrid();
  const viewport = scroll?.readViewport() ?? undefined;
  if (scroll && !viewport) return;
  const content = viewport && readMeasuredFrame(viewport.content, measure);
  const frame = readMeasuredFrame(host, measure);
  const contentAfter = viewport && readMeasuredFrame(viewport.content, measure);
  const after = scroll?.readViewport() ?? undefined;
  if (
    !frame ||
    host !== readGrid() ||
    !sameOverviewViewport(viewport, after) ||
    viewport?.offset !== after?.offset ||
    (viewport &&
      (!content ||
        !contentAfter ||
        content.x !== contentAfter.x ||
        content.y !== contentAfter.y))
  )
    return;
  return {
    host,
    viewport,
    frame,
    anchor: { x: frame.x - (content?.x ?? 0), y: frame.y - (content?.y ?? 0) },
  };
}

export type OverviewDragGeometry = NonNullable<
  ReturnType<typeof readOverviewDragGeometry>
>;

/** Ignore preview-driven height changes and real scroll movement. Retire a
 * translated grid, a resized grid, or a replaced native route/host instead. */
export function sameOverviewDragOrigin(
  start: OverviewDragGeometry,
  current: OverviewDragGeometry,
) {
  return (
    start.host === current.host &&
    sameOverviewViewport(start.viewport, current.viewport) &&
    Math.abs(start.frame.width - current.frame.width) < 1 &&
    Math.abs(start.anchor.x - current.anchor.x) < 1 &&
    Math.abs(start.anchor.y - current.anchor.y) < 1
  );
}

export function overviewDropTarget(
  drag: {
    from: number;
    origin: OverviewDragGeometry;
    slots: ReturnType<typeof overviewWidgetInsertionSlots>;
    target?: number;
  },
  point: { x: number; y: number },
  width: number,
  current: OverviewDragGeometry,
) {
  if (!allowsOverviewDrop(point, current.viewport)) return;
  const x = point.x - current.frame.x;
  return pickOverviewWidgetInsertion(
    drag.slots,
    { x: I18nManager.isRTL ? width - x : x, y: point.y - current.frame.y },
    { width, height: drag.origin.frame.height },
    drag.target ?? drag.from,
  );
}
