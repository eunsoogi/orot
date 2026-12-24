import { I18nManager } from 'react-native';
import type { OverviewDragGeometry } from './overviewWidgetGridMeasurement';
import type { overviewWidgetInsertionSlots } from './overviewWidgetInsertionSlots';

type Point = Readonly<{ x: number; y: number }>;
type Slot = ReturnType<typeof overviewWidgetInsertionSlots>[number];

export type OverviewWidgetLift = Point & {
  readonly from: number;
  readonly home: Slot;
};

export type OverviewWidgetPickup = {
  readonly anchor: Point;
  readonly windowPoint: Point;
};

export function physicalOverviewSlotX(slot: Slot, width: number) {
  return I18nManager.isRTL ? width - slot.x - slot.width : slot.x;
}

/** Resolve where the finger holds the card in window points, or nothing when the
 * native touch lies outside the measured card. */
export function readOverviewWidgetPickup(
  slot: Slot,
  frame: OverviewDragGeometry['frame'],
  anchor: Point,
  windowPoint: Point,
) {
  if (
    ![anchor.x, anchor.y, windowPoint.x, windowPoint.y].every(
      Number.isFinite,
    ) ||
    anchor.x < 0 ||
    anchor.x > slot.width ||
    anchor.y < 0 ||
    anchor.y > slot.height
  )
    return;
  return {
    x: frame.x + physicalOverviewSlotX(slot, frame.width) + anchor.x,
    y: frame.y + slot.y + anchor.y,
  };
}

export function overviewWidgetFingerPosition(
  grab: Point,
  pickup: OverviewWidgetPickup,
  windowPoint: Point,
) {
  return {
    x: grab.x + windowPoint.x - pickup.windowPoint.x,
    y: grab.y + windowPoint.y - pickup.windowPoint.y,
  };
}

/** Keep the pickup offset while the grid scrolls underneath. The held point stops
 * at the visible viewport, so the card never leaves the reachable area. */
export function locateLiftedOverviewWidget(
  anchor: Point,
  point: Point,
  slot: Slot,
  { frame, viewport }: OverviewDragGeometry,
) {
  const clip = viewport ?? frame;
  const x = Math.max(clip.x, Math.min(point.x, clip.x + clip.width));
  const y = Math.max(clip.y, Math.min(point.y, clip.y + clip.height));
  return {
    x: x - frame.x - anchor.x - physicalOverviewSlotX(slot, frame.width),
    y: y - frame.y - anchor.y - slot.y,
  };
}
