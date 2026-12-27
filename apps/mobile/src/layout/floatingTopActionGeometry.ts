import { PixelRatio } from 'react-native';
import { appSpacing } from './appSpacing';
import { appFontSizes, appLineHeights } from './appTypography';
import {
  pageHeadingHorizontalInset,
  pageHeadingStyles,
} from './pageHeadingPresentation';

/** One target, one gap and one trailing edge for Settings and every top action. */
export const topActionTarget = 44;
export const topActionGap = appSpacing.sm;
export const topActionGutter = pageHeadingHorizontalInset;

/** A title beside the buttons needs this much room; with less it starts below. */
export const topActionTitleRoom = 120;

/**
 * The line of Settings: how far the centre of the top buttons is below the safe
 * top, or below the edge of a sheet. It is the centre of a one-line title of a
 * root screen without other top buttons (Records, Settings), which is as high as
 * its font outside the default text size, up to the next pixel. Overview shows
 * no title and no other top button; its Settings stays higher.
 */
export function topActionLine(fontScale: number) {
  const pixels = PixelRatio.get();
  const title =
    fontScale === 1
      ? appLineHeights.pageTitle
      : Math.ceil(appFontSizes.pageTitle * fontScale * pixels) / pixels;
  return pageHeadingStyles.inset.paddingTop + title / 2;
}

/** First free point below the buttons, for what cannot share their line. */
export const topActionClearance = (fontScale: number) =>
  topActionLine(fontScale) + topActionTarget / 2 + topActionGap;

export type TopActionRect = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export const topActionRun = (count: number) =>
  count > 0 ? count * topActionTarget + (count - 1) * topActionGap : 0;

/** How many buttons a line holds. They do not wait for room beside the title;
 * what does not fit follows the shared More and Delete rule, never a new row. */
export function topActionCapacity(width: number, reserved: number) {
  const free = width - 2 * topActionGutter - reserved;
  return Math.max(
    1,
    Math.floor((free + topActionGap) / (topActionTarget + topActionGap)),
  );
}

/** What the buttons ask of the title: room beside them, or a start below them. */
export type TopActionTitle = {
  readonly line: number;
  readonly inset: number;
  /** Set when too little room is left beside the buttons. */
  readonly below?: number;
};

export function topActionTitle(
  width: number,
  reserved: number,
  count: number,
  fontScale: number,
): TopActionTitle {
  const inset = reserved + topActionRun(count) + topActionGap;
  const line = topActionLine(fontScale);
  return width - 2 * topActionGutter - inset >= topActionTitleRoom
    ? { line, inset }
    : { line, inset: 0, below: topActionClearance(fontScale) };
}

/** How far a run moves in from its trailing edge to stay clear of the camera. */
export function topActionOffset(
  right: number,
  minimumLeft: number,
  top: number,
  width: number,
  obstacles: readonly TopActionRect[],
) {
  let edge = right;
  for (const frame of [...obstacles].sort((a, b) => b.x - a.x)) {
    if (
      frame.y < top + topActionTarget &&
      frame.y + frame.height > top &&
      frame.x < edge &&
      frame.x + frame.width > edge - width
    )
      edge = frame.x - topActionGap;
  }
  return Math.min(Math.max(0, right - minimumLeft - width), right - edge);
}
