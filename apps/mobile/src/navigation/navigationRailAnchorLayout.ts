import { appSpacing } from '../layout/appSpacing';
import {
  NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT,
  NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING,
  type RightNavigationRootLayout,
} from './navigationRootLayout';

interface RailAnchored {
  readonly railAnchor?: 'default' | 'top' | 'bottom';
}

const step =
  NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT +
  NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING;
/** Back and a different task, or a task and a destructive one, stay 24pt apart. */
export const NAVIGATION_RAIL_ANCHOR_SEPARATION = appSpacing.xxl;

/** Top-anchored actions lead the flexible gap; default and bottom ones follow it. */
export function splitRailAnchors<T extends RailAnchored>(
  actions: readonly T[],
) {
  return {
    top: actions.filter(action => action.railAnchor === 'top'),
    bottom: actions.filter(action => action.railAnchor !== 'top'),
  };
}

/**
 * Whether a non-root right rail can hold its top-anchored and bottom-anchored page actions
 * apart: Back, a 24pt separation, every control with its stack gap, and the spacer's gap.
 * When it cannot, a screen moves its top actions to the body so the rail keeps only the
 * bottom (destructive) action instead of merging them next to it or into More.
 */
export function fitsRailAnchorSplit({
  layout,
  height = layout.windowHeight,
  bottomInset = layout.railBottomInset,
  hasContextualBack = true,
  actionCount,
}: {
  layout: RightNavigationRootLayout;
  height?: number;
  bottomInset?: number;
  hasContextualBack?: boolean;
  actionCount: number;
}): boolean {
  if (layout.railSide === 'left') return false;
  const required =
    actionCount * step + NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING;
  return (
    height - railAnchorTop(layout, hasContextualBack) - bottomInset >= required
  );
}

function railAnchorTop(
  layout: RightNavigationRootLayout,
  hasContextualBack: boolean,
) {
  return (
    layout.railTopInset +
    (hasContextualBack
      ? NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT +
        NAVIGATION_RAIL_ANCHOR_SEPARATION
      : 0)
  );
}

/**
 * Opens a non-root right-rail page dock from below Back to the rail end when an action asks
 * for the top slot, so top and bottom anchors share one dock. Every other layout keeps the
 * legacy bottom-anchored allocation unchanged.
 */
export function navigationRailAnchorInsets({
  layout,
  height,
  bottomInset,
  hasRootTabs,
  hasContextualBack,
  actions,
  legacy,
}: {
  layout: RightNavigationRootLayout | undefined;
  height: number;
  bottomInset: number | undefined;
  hasRootTabs: boolean;
  hasContextualBack: boolean;
  actions: readonly RailAnchored[];
  legacy: { capacity: number; pageTopInset: number; pageBottomInset: number };
}) {
  const fallback = {
    split: false,
    capacity: legacy.capacity,
    railTopInset: legacy.pageTopInset,
    railBottomInset: legacy.pageBottomInset,
  };
  if (
    !layout ||
    layout.railSide === 'left' ||
    hasRootTabs ||
    !actions.some(action => action.railAnchor === 'top')
  )
    return fallback;
  const bottom = bottomInset ?? layout.railBottomInset;
  if (
    !fitsRailAnchorSplit({
      layout,
      height,
      bottomInset: bottom,
      hasContextualBack,
      actionCount: actions.length,
    })
  )
    return fallback;
  return {
    split: true,
    capacity: actions.length,
    railTopInset: railAnchorTop(layout, hasContextualBack),
    railBottomInset: bottom,
  };
}
