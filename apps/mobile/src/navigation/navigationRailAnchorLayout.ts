import {
  NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT,
  NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING,
  type RightNavigationRootLayout,
} from './navigationRootLayout';
import { pageRailSpan } from './navigationPageActionLayout';
import {
  pinnedActionIndex,
  pinnedActionSlots,
  type PlacedPageAction,
} from './navigationPinnedAction';

const step =
  NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT +
  NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING;

/** Top-anchored actions lead the flexible gap; default and bottom ones follow it. */
export function splitRailAnchors<T extends PlacedPageAction>(
  actions: readonly T[],
) {
  return {
    top: actions.filter(action => action.railAnchor === 'top'),
    bottom: actions.filter(action => action.railAnchor !== 'top'),
  };
}

/**
 * Whether a non-root right rail can hold its top-anchored and bottom-anchored page actions
 * apart: Back at the ordinary control pitch, the page controls, and the spacer's gap.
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
  return layout.railTopInset + (hasContextualBack ? step : 0);
}

/**
 * Opens a non-root right-rail page dock from below Back to the rail end when an action asks
 * for the top slot, so top and bottom anchors share one dock. A dock with Delete keeps this
 * frame when some actions go into More, so the frame never depends on how many there are.
 * Every other layout keeps the legacy bottom-anchored allocation unchanged.
 */
export function navigationRailAnchorInsets({
  layout,
  height,
  bottomInset,
  hasRootTabs,
  hasContextualBack,
  contextualBackOnly = false,
  actions,
  legacy,
}: {
  layout: RightNavigationRootLayout | undefined;
  height: number;
  bottomInset: number | undefined;
  hasRootTabs: boolean;
  hasContextualBack: boolean;
  contextualBackOnly?: boolean;
  actions: readonly PlacedPageAction[];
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
  const top = railAnchorTop(layout, hasContextualBack);
  // Only tighten an already complete direct run after a lone Back. The
  // measured span preserves both groups' spacer and never promotes More.
  const fitsDirectRun =
    hasContextualBack &&
    contextualBackOnly &&
    legacy.capacity >= actions.length &&
    height - top - bottom >=
      pageRailSpan(
        actions.length,
        actions.some(action => action.railAnchor !== 'top'),
      );
  if (
    !fitsDirectRun &&
    !fitsRailAnchorSplit({
      layout,
      height,
      bottomInset: bottom,
      hasContextualBack,
      actionCount: actions.length,
    })
  ) {
    const room =
      height - top - bottom - NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING;
    const capacity = Math.max(legacy.capacity, Math.floor(room / step));
    return pinnedActionIndex(actions) >= 0 &&
      legacy.capacity < actions.length &&
      capacity >= pinnedActionSlots(actions)
      ? { split: true, capacity, railTopInset: top, railBottomInset: bottom }
      : fallback;
  }
  return {
    split: true,
    capacity: actions.length,
    railTopInset: top,
    railBottomInset: bottom,
  };
}
