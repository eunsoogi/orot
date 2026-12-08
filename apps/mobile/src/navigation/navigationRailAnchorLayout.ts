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
  const top =
    layout.railTopInset +
    (hasContextualBack
      ? NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT +
        NAVIGATION_RAIL_ANCHOR_SEPARATION
      : 0);
  const bottom = bottomInset ?? layout.railBottomInset;
  // Each control and stack gap, plus the flexible spacer's extra gap between groups.
  const required =
    actions.length * step + NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING;
  if (!(height - top - bottom >= required)) return fallback;
  return {
    split: true,
    capacity: actions.length,
    railTopInset: top,
    railBottomInset: bottom,
  };
}
