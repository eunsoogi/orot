import { createContext } from 'react';
import type { RefObject } from 'react';
import type { HostInstance } from 'react-native';
import type { NavigationGeometryRect } from './navigationGeometry';

export type RegisteredHeaderLane = {
  readonly band: NavigationGeometryRect;
  readonly title: NavigationGeometryRect;
  readonly probe?: object;
};
export type RegisteredHeaderActionRow = {
  readonly start: number;
  readonly top: number;
  readonly width: number;
};
export type RegisteredHeaderLaneReporter = (
  band: RefObject<HostInstance | null>,
  title: NavigationGeometryRect,
  topGutter?: number,
  probe?: object,
) => (() => void) | undefined;
export type RegisteredHeaderLaneBinding = {
  readonly attachmentKey: string;
  readonly report: RegisteredHeaderLaneReporter;
  readonly fittedProbe?: object;
};
export const RegisteredHeaderLaneContext = createContext<
  RegisteredHeaderLaneBinding | undefined
>(undefined);

const endX = ({ x, width }: NavigationGeometryRect) => x + width;
const endY = ({ y, height }: NavigationGeometryRect) => y + height;
export const validHeaderRect = (rect: NavigationGeometryRect) =>
  [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) &&
  rect.width > 1 &&
  rect.height > 1;

/** A pinned title can lend only the missing target height from a positive
 * existing top gutter. Move its relative title coordinates with the receipt
 * so the real title, density, and scroll boundary stay where they were. */
export function includePinnedHeadingGutter(
  band: NavigationGeometryRect,
  title: NavigationGeometryRect,
  target: number,
  topGutter = 0,
): RegisteredHeaderLane {
  if (!Number.isFinite(topGutter)) return { band, title };
  const borrowed = Math.max(
    0,
    Math.min(topGutter, band.y, target - band.height),
  );
  return borrowed > 0
    ? {
        band: { ...band, y: band.y - borrowed, height: band.height + borrowed },
        title: { ...title, y: title.y + borrowed },
      }
    : { band, title };
}

type Options = {
  lane: NavigationGeometryRect;
  receipt: RegisteredHeaderLane;
  obstacles: readonly NavigationGeometryRect[];
  count: number;
  target: number;
  gap: number;
  gutter: number;
  gearClearance: number;
  rtl: boolean;
};

/** Fit one row in the actual existing heading, never a new strip. Title,
 * keyboard, native occlusions and Gear keep their own occupied area. */
export function fitRegisteredHeaderActionRow({
  lane,
  receipt,
  obstacles,
  count,
  target,
  gap,
  gutter,
  gearClearance,
  rtl,
}: Options): RegisteredHeaderActionRow | undefined {
  const { band, title } = receipt;
  if (count < 1 || !validHeaderRect(band) || !validHeaderRect(title)) return;
  // Reported frames are relative to the route content before compact clearance.
  const width = count * target + (count - 1) * gap;
  const insideLeft = Math.max(band.x, gutter) + (rtl ? gearClearance : 0);
  const insideRight =
    Math.min(endX(band), lane.width - gutter) - (rtl ? 0 : gearClearance);
  const minTop = Math.max(band.y, 0);
  const maxTop = Math.min(endY(band), lane.height) - target;
  if (insideRight - insideLeft < width || maxTop < minTop) return;
  const titleRect = { ...title, x: band.x + title.x, y: band.y + title.y };
  const top = Math.max(
    minTop,
    Math.min(maxTop, titleRect.y + (title.height - target) / 2),
  );
  const blocks = [
    titleRect,
    ...obstacles.map(rect => ({
      ...rect,
      x: rect.x - lane.x,
      y: rect.y - lane.y,
    })),
  ].filter(
    rect => validHeaderRect(rect) && rect.y < top + target && endY(rect) > top,
  );
  // Mirror logical trailing so one interval search handles both writing directions.
  const leading = rtl ? lane.width - insideRight : insideLeft;
  let trailing = rtl ? lane.width - insideLeft : insideRight;
  const intervals = blocks
    .map(rect =>
      rtl
        ? { left: lane.width - endX(rect), right: lane.width - rect.x }
        : { left: rect.x, right: endX(rect) },
    )
    .sort((a, b) => b.right - a.right);
  for (const { left, right } of intervals) {
    if (left < trailing + gap && right + gap > trailing - width)
      trailing = Math.min(trailing, left - gap);
  }
  if (trailing - width < leading) return;
  return { start: trailing - width, top, width };
}
