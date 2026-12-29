import type { ViewStyle } from 'react-native';
import { appSpacing } from './appSpacing';

/** Nominal one-line targets and insets; the actual button may grow with text. */
export const appButtonSizeGeometry = {
  regular: {
    minHeight: 48,
    paddingHorizontal: appSpacing.lg,
    paddingVertical: appSpacing.md,
  },
  compact: {
    minHeight: 44,
    paddingHorizontal: appSpacing.md,
    paddingVertical: appSpacing.sm,
  },
} as const;

/** Keep the base one-line capsule radius when Dynamic Type grows the frame.
 * A shorter inset (including a painted text treatment) needs a smaller corner,
 * not a narrower label. At the content corner (x, y), the circle of radius r
 * must stay at least 4pt away: (r - x)^2 + (r - y)^2 <= (r - 4)^2.
 * The upper solution bounds the radius without additional layout passes.
 */
export function filledButtonGeometry(
  size: keyof typeof appButtonSizeGeometry,
  frame: ViewStyle,
) {
  const base = appButtonSizeGeometry[size];
  const clearance = appSpacing.xs;
  const inset = (value: ViewStyle['paddingHorizontal'], fallback: number) =>
    Math.max(clearance, typeof value === 'number' ? value : fallback);
  const x = inset(frame.paddingHorizontal, base.paddingHorizontal);
  const y = inset(frame.paddingVertical, base.paddingVertical);
  const safeRadius =
    x + y - clearance + Math.sqrt(2 * (x - clearance) * (y - clearance));
  return {
    borderRadius: Math.min(base.minHeight / 2, Math.floor(safeRadius)),
    paddingHorizontal: x,
    paddingVertical: y,
  };
}
