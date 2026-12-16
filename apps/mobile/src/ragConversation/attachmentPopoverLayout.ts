import type {
  NavigationGeometryInsets,
  NavigationGeometryRect,
} from '../navigation/navigationGeometry';
import { appSpacing } from '../layout/appSpacing';

type Rect = NavigationGeometryRect;
type Layout = {
  readonly width: number;
  readonly height: number;
  readonly fontScale: number;
  readonly anchor?: Rect;
  readonly insets: NavigationGeometryInsets;
  readonly viewport: NavigationGeometryInsets;
  readonly keyboard: number;
  readonly regions?: readonly Rect[];
};

const gap = appSpacing.sm;
const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(value, max));

/** Anchor in window coordinates, inside the same usable pane as the composer.
 * An old measurement from before rotation must never push the card offscreen. */
export function attachmentPopoverLayout({
  width,
  height,
  fontScale,
  anchor,
  insets,
  viewport,
  keyboard,
  regions,
}: Layout) {
  const pane =
    anchor &&
    regions?.find(r => {
      const x = anchor.x + anchor.width / 2;
      const y = anchor.y + anchor.height / 2;
      return x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;
    });
  const leading = Math.max(insets.left, viewport.left, pane?.x ?? 0) + gap;
  const trailing =
    Math.min(
      width - Math.max(insets.right, viewport.right),
      pane ? pane.x + pane.width : width,
    ) - gap;
  const top = Math.max(insets.top, viewport.top, pane?.y ?? 0) + gap;
  const base =
    Math.min(
      height - Math.max(insets.bottom, viewport.bottom, keyboard),
      pane ? pane.y + pane.height : height,
    ) - gap;
  const maxWidth = Math.max(
    0,
    Math.min(trailing - leading, Math.ceil(272 * Math.max(1, fontScale))),
  );
  const left = clamp(anchor?.x ?? leading, leading, trailing - maxWidth);
  const edge = clamp(
    anchor ? anchor.y + anchor.height : base,
    Math.min(base, top + 44 + 2 * appSpacing.md),
    base,
  );
  return {
    left,
    bottom: height - edge,
    maxWidth,
    maxHeight: Math.max(0, edge - top),
  };
}
