import {
  pageHeadingHorizontalInset,
  pageHeadingStyles,
} from '../layout/pageHeadingPresentation';
import type { NavigationContentFrame } from '../navigation/navigationContentFrame';

interface Options {
  readonly frame: NavigationContentFrame | null;
  readonly clearBelow: number;
  readonly headingWidth: number;
  readonly titleHeight: number;
  readonly trailing: number;
  readonly rtl: boolean;
  readonly target: number;
  readonly gap: number;
  readonly count: number;
}

interface ActionBand {
  readonly width: number;
  readonly offset: number;
  readonly reservedFlowHeight?: number;
  readonly start?: number;
  readonly end?: number;
}

/** Keep the mounted controls inside the physical route and outside every mask.
 * Both page hosts use the same top inset; mode changes use the widest group. */
export function planDietHomeBelowGear({
  frame,
  clearBelow,
  headingWidth,
  titleHeight,
  trailing,
  rtl,
  target,
  gap,
  count,
}: Options): ActionBand | undefined {
  const pageTop = pageHeadingStyles.inset.paddingTop;
  const rowTop = pageTop + titleHeight + gap;
  const earliestFlow = Math.max(clearBelow, rowTop);
  const maxColumns = Math.min(
    count,
    Math.floor((headingWidth + gap) / (target + gap)),
  );
  const runWidth = (columns: number) => columns * target + (columns - 1) * gap;
  if (!frame)
    return {
      width: runWidth(Math.max(1, maxColumns)),
      offset: earliestFlow - rowTop,
    };
  if (maxColumns < 1) return;
  const available = frame.availableContentFrame;
  const left = available.x + pageHeadingHorizontalInset;
  const right = left + headingWidth;
  const masks = frame.reservedRegions
    .filter(region => region.kind === 'occlusion' && region.isActive)
    .map(region => region.frame)
    .sort((a, b) => a.y - b.y);
  const fitBand = (columns: number): ActionBand | undefined => {
    const width = runWidth(columns);
    const rows = Math.ceil(count / columns);
    const height = rows * target + (rows - 1) * gap;
    const trailingX = rtl ? left : right - width;
    const fit = (x: number, first: number, bottom = available.height) => {
      if (x < available.x || x + width > available.x + available.width) return;
      let top = first;
      for (const mask of masks) {
        const intersects =
          mask.x < x + width &&
          mask.x + mask.width > x &&
          mask.y < available.y + top + height &&
          mask.y + mask.height > available.y + top;
        if (intersects) top = mask.y + mask.height - available.y + gap;
      }
      return top + height <= bottom ? top : undefined;
    };
    const candidates = (min: number, max: number) => {
      const preferred = rtl ? min : max;
      const opposite = rtl ? max : min;
      const neighbors = masks
        .flatMap(mask => [mask.x - width, mask.x + mask.width])
        .filter(x => x > min && x < max)
        .sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred));
      return new Set([preferred, opposite, ...neighbors]);
    };
    for (const x of candidates(left, right - width)) {
      const top = fit(x, earliestFlow);
      if (top !== undefined) {
        const start =
          x === trailingX ? undefined : rtl ? right - x - width : x - left;
        // Reserve all wrapped rows so selection cannot move the body below.
        return {
          width,
          offset: top - rowTop,
          start,
          ...(rows > 1 ? { reservedFlowHeight: height } : {}),
        };
      }
    }

    // The overlay may borrow only empty trailing width from the measured title.
    if (trailing >= width && trailing < headingWidth) {
      const min = rtl ? left : right - trailing;
      const max = rtl ? left + trailing - width : right - width;
      for (const x of candidates(min, max)) {
        const top = fit(
          x,
          Math.max(pageTop, clearBelow),
          Math.min(available.height, pageTop + titleHeight),
        );
        if (top !== undefined)
          return {
            width,
            offset: top - pageTop,
            end: rtl ? x - left : right - x - width,
          };
      }
    }
  };

  // Keep every direct control if a narrower, unobstructed wrap can still fit.
  for (let columns = maxColumns; columns > 0; columns--) {
    const band = fitBand(columns);
    if (band) return band;
  }
}
