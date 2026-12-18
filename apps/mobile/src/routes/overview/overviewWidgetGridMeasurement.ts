import type { ComponentRef } from 'react';
import { I18nManager, type View } from 'react-native';
import type { useNavigationRouteScrollPosition } from '../../navigation/NavigationRouteScrollView';
import {
  pickOverviewWidgetInsertion,
  type overviewWidgetInsertionSlots,
} from './overviewWidgetInsertionSlots';
import type { createRouteDragScroll } from '../../navigation/createRouteDragScroll';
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

type DragMarkerObservation = {
  readonly releasing: boolean;
  readonly marker: { readonly current: OverviewWidgetGridHost | null };
  readonly drag: {
    readonly origin: { readonly frame: GridFrame };
    readonly point: { readonly y: number };
  };
};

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
  preview?: DragMarkerObservation,
) {
  const host = readGrid();
  const viewport = scroll?.readViewport() ?? undefined;
  if (scroll && !viewport) return;
  const content = viewport && readMeasuredFrame(viewport.content, measure);
  const frame = readMeasuredFrame(host, measure);
  // Every release requires the painted target. Movement only needs to read
  // the marker when it extends the original grid.
  const markerRef =
    frame &&
    preview &&
    (preview.releasing ||
      preview.drag.point.y - frame.y > preview.drag.origin.frame.height)
      ? preview.marker
      : undefined;
  const markerHost = markerRef?.current ?? null;
  const renderedMarker = markerHost
    ? readMeasuredFrame(markerHost, measure)
    : undefined;
  const contentAfter = viewport && readMeasuredFrame(viewport.content, measure);
  const after = scroll?.readViewport() ?? undefined;
  if (
    !frame ||
    host !== readGrid() ||
    (markerRef && markerRef.current !== markerHost) ||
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
    edgeContent: content?.width === contentAfter?.width ? content : undefined,
    frame,
    renderedMarker,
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

/** The measured content and viewport authorize only a physical x lane. Do not
 * impose the grid's vertical hit bounds on scrolling toward another row. */
export function scrollWithinOverviewWidgetLane(
  edge: ReturnType<typeof createRouteDragScroll>,
  point: { readonly x: number; readonly y: number },
  initial: OverviewDragGeometry,
  recheck: () => OverviewDragGeometry | undefined,
) {
  const ownsColumn = ({ frame, viewport, edgeContent }: OverviewDragGeometry) =>
    Boolean(
      viewport &&
      edgeContent &&
      point.x >= Math.max(frame.x, viewport.x, edgeContent.x) &&
      point.x <=
        Math.min(
          frame.x + frame.width,
          viewport.x + viewport.width,
          edgeContent.x + edgeContent.width,
        ),
    );
  if (!ownsColumn(initial)) return;
  edge(point.y, () => {
    // Native content measurement may finish after this pointer has moved or
    // after the route has retired. The lease must not scroll the old sample.
    const current = recheck();
    return (
      !!current &&
      initial.viewport?.offset === current.viewport?.offset &&
      ownsColumn(current)
    );
  });
}

export function matchesOverviewRenderedMarker(
  slot: ReturnType<typeof overviewWidgetInsertionSlots>[number],
  width: number,
  current: OverviewDragGeometry,
) {
  const marker = current.renderedMarker;
  const expectedX =
    current.frame.x +
    (I18nManager.isRTL ? width - slot.x - slot.width : slot.x);
  return (
    !!marker &&
    Math.abs(marker.x - expectedX) < 1 &&
    Math.abs(marker.y - current.frame.y - slot.y) < 1 &&
    Math.abs(marker.width - slot.width) < 1 &&
    Math.abs(marker.height - slot.height) < 1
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
  const y = point.y - current.frame.y;
  const originalHeight = drag.origin.frame.height;
  if (y > originalHeight) {
    const slot =
      drag.target === undefined ? undefined : drag.slots[drag.target];
    const marker = current.renderedMarker;
    if (
      !current.viewport ||
      !slot ||
      !marker ||
      x < 0 ||
      x > current.frame.width ||
      y > current.frame.height
    )
      return;
    return matchesOverviewRenderedMarker(slot, width, current) &&
      allowsOverviewDrop(point, marker)
      ? slot.slot
      : undefined;
  }
  return pickOverviewWidgetInsertion(
    drag.slots,
    { x: I18nManager.isRTL ? width - x : x, y },
    { width, height: Math.min(originalHeight, current.frame.height) },
    drag.target ?? drag.from,
  );
}
