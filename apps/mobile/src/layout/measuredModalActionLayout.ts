import {
  type NavigationGeometryRect as Rect,
  type NavigationGeometrySnapshot,
} from '../navigation/navigationGeometry';
import { measuredSafeActionSlot } from '../navigation/measuredSafeActionSlot';
import { fitMeasuredActionRow } from '../navigation/navigationMeasuredActionGeometry';
import { validHeaderRect } from '../navigation/navigationRegisteredHeaderLane';
import { NAVIGATION_MINIMUM_ACTION_TARGET as target } from '../navigation/navigationLayout';
import { appSpacing } from './appSpacing';

/** An intrinsic child may lend only the empty band it actually measured. */
export type ModalBodyTopClearance = Readonly<{
  width: number;
  height: number;
  emptyTop: number;
}>;

interface ModalFrames {
  /** Actual native host and direct body/heading frames, all in window points. */
  readonly host: Rect;
  readonly body: Rect;
  readonly heading?: Rect;
  readonly bodyTopClearance?: ModalBodyTopClearance;
}

const endX = (r: Rect) => r.x + r.width;
const endY = (r: Rect) => r.y + r.height;
const intersection = (a: Rect, b: Rect): Rect => {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return {
    x,
    y,
    width: Math.min(endX(a), endX(b)) - x,
    height: Math.min(endY(a), endY(b)) - y,
  };
};

function modalNativeObstructions(geometry: NavigationGeometrySnapshot) {
  const obstructions = geometry.reservedRegions.flatMap(region =>
    region.isActive ? [region.frame] : [],
  );
  if (geometry.dockedKeyboardFrame)
    obstructions.push(geometry.dockedKeyboardFrame);
  if (geometry.systemTopBarFrame) obstructions.push(geometry.systemTopBarFrame);
  if (
    (geometry.navigationSide === 'left' ||
      geometry.navigationSide === 'right') &&
    geometry.navigationFrame
  )
    obstructions.push(geometry.navigationFrame);
  return obstructions;
}

/** Before the sibling measurement arrives, the ordinary in-flow SafeArea
 * dock can only borrow an entirely clear current native viewport. No pending
 * dock may activate through an obstruction whose actual host fit is unknown. */
export function modalStockDockIsUnobstructed(
  geometry: NavigationGeometrySnapshot | null,
) {
  if (!geometry) return true;
  if (geometry.hingeObservationPending) return false;
  const safe = intersection(
    geometry.viewportBounds ?? geometry.windowBounds,
    geometry.safeAreaFrame,
  );
  return (
    safe.width >= target &&
    safe.height >= target &&
    modalNativeObstructions(geometry).every(block => {
      const overlap = intersection(safe, block);
      return overlap.width <= 0 || overlap.height <= 0;
    })
  );
}

export function modalBodyTopClearanceMatches(
  body: Rect,
  clearance: ModalBodyTopClearance,
) {
  return (
    [clearance.width, clearance.height, clearance.emptyTop].every(
      Number.isFinite,
    ) &&
    clearance.width > 0 &&
    clearance.height > 0 &&
    clearance.emptyTop >= 0 &&
    clearance.emptyTop <= clearance.height &&
    Math.abs(clearance.width - body.width) <= 1 &&
    Math.abs(clearance.height - body.height) <= 1
  );
}

export type ModalActionFit = {
  readonly start: number;
  readonly top: number;
  readonly bottom: number;
  readonly width: number;
  readonly pageSize: number;
};

/** Use natural title/body separation and actual safe window bounds, never an
 * invented header row. The body owns its whole vertical scrolling lane.
 * When the top has no complete target, the preexisting compact direct dock
 * may consume only its measured bottom band. */
export function measuredModalActionLayout(
  { host, body, heading, bodyTopClearance }: ModalFrames,
  geometry: NavigationGeometrySnapshot,
  actions: number,
  gutter: number,
  rtl: boolean,
) {
  const available = intersection(
    intersection(host, geometry.viewportBounds ?? geometry.windowBounds),
    geometry.safeAreaFrame,
  );
  if (
    !validHeaderRect(host) ||
    ![body.x, body.y, body.width, body.height].every(Number.isFinite) ||
    body.width <= 1 ||
    body.height < 0 ||
    (heading && !validHeaderRect(heading))
  )
    return;
  // A valid measured host may have no physically usable intersection. This
  // is a settled no-fit result, not permission to paint a speculative dock.
  if (
    !validHeaderRect(available) ||
    available.width < target ||
    available.height < target
  )
    return { top: undefined, bottom: undefined };
  // The in-flow lower dock may end beside a partial docked keyboard or
  // immediately above it. Other obstructions cannot invent a higher dock.
  const keyboard = geometry.dockedKeyboardFrame;
  const keyboardOverlap = keyboard && intersection(available, keyboard);
  const lowerY =
    keyboardOverlap &&
    keyboardOverlap.width > 0 &&
    keyboardOverlap.height > 0 &&
    endY(keyboardOverlap) >= endY(available)
      ? Math.max(available.y, keyboardOverlap.y - target)
      : endY(available) - target;
  const native = modalNativeObstructions(geometry);
  // A scroll lane may be shorter now because the direct dock is mounted.
  // Its top boundary and cross axis, not that temporary height, certify free space.
  const emptyTop =
    bodyTopClearance && modalBodyTopClearanceMatches(body, bodyTopClearance)
      ? Math.max(0, bodyTopClearance.emptyTop - appSpacing.xs)
      : 0;
  const bodyLane = {
    ...body,
    y: body.y + emptyTop,
    height: Math.max(body.height, endY(host) - body.y) - emptyTop,
  };
  const fit = (
    edge: 'top' | 'bottom',
    occupied: readonly Rect[],
  ): ModalActionFit | undefined => {
    const safe = available;
    if (!validHeaderRect(safe) || safe.width < target || safe.height < target)
      return;
    // Close must remain direct, not disappear onto a secondary top page.
    // First honor the visual inset; when it prevents a genuine target use
    // the actual safe aperture, not decorative spacing as a physical limit.
    for (
      let count = actions;
      count >= (edge === 'top' ? actions : 1);
      count--
    ) {
      for (const inset of gutter ? [gutter, 0] : [0]) {
        const band = {
          ...safe,
          x: safe.x + inset,
          width: safe.width - 2 * inset,
        };
        const area =
          edge === 'top'
            ? {
                ...band,
                height: Math.min(
                  band.height,
                  Math.max(target, bodyLane.y - band.y),
                ),
              }
            : { ...band, y: lowerY, height: endY(band) - lowerY };
        if (edge === 'bottom') {
          const width = count * target + (count - 1) * appSpacing.sm;
          const slot = measuredSafeActionSlot(
            { availableContentFrame: area, viewportFrame: host },
            rtl ? 'left' : 'right',
            occupied,
            target,
            width,
          );
          if (slot)
            return {
              start: rtl ? host.width - slot.left - width : slot.left,
              top: host.height - slot.bottom - target,
              bottom: slot.bottom,
              width,
              pageSize: count,
            };
          continue;
        }
        const row = fitMeasuredActionRow({
          band: area,
          occupied,
          count,
          target,
          gap: appSpacing.sm,
          rtl,
          preferredTop: area.y,
        });
        if (row)
          return {
            start: rtl ? endX(host) - endX(row) : row.x - host.x,
            top: row.y - host.y,
            bottom: endY(host) - endY(row),
            width: row.width,
            pageSize: count,
          };
      }
    }
  };
  return {
    top: fit('top', [...native, bodyLane, ...(heading ? [heading] : [])]),
    bottom: fit('bottom', [...native, ...(heading ? [heading] : [])]),
  };
}
