import { appSpacing } from '../layout/appSpacing';
import {
  NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT,
  NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING,
  NAVIGATION_ROOT_BACK_GROUP_HEIGHT,
  NAVIGATION_ROOT_RAIL_HEIGHT,
} from './navigationRootLayout';
import {
  pinnedActionIndex,
  pinnedActionSlots,
  splitPageActions,
  type PageActionSplit,
  type PlacedPageAction,
} from './navigationPinnedAction';

const step =
  NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT +
  NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING;
const groupGap = appSpacing.sm;

/** Only the separator between two genuine groups gets two intervals. An
 * elastic spacer at the edge is not a control and owns no fixed clearance. */
export function pageRailSpan(count: number, hasTwoGroups: boolean): number {
  return count === 0
    ? 0
    : count * step -
        (hasTwoGroups ? 0 : NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING);
}

function hasSplitPageRailGroups(
  actions: readonly PlacedPageAction[],
  visibleCount: number,
): boolean {
  // Which actions are direct changes with the screen state. Beside Delete, always
  // charge for both groups so that the state cannot change what fits.
  if (pinnedActionIndex(actions) >= 0)
    return (
      visibleCount > 1 &&
      actions.some(action => action.railAnchor === 'top') &&
      actions.some(action => action.railAnchor !== 'top')
    );
  const { visible, overflow } = splitPageActions(actions, visibleCount);
  return (
    visible.some(action => action.railAnchor === 'top') &&
    (overflow.length > 0 || visible.some(action => action.railAnchor !== 'top'))
  );
}

/** Tighten a single page run after commit filtering or overflow chose the
 * actual controls. An admitted split keeps its deliberate elastic region. */
export function fittedPageRailRun(
  actions: readonly PlacedPageAction[],
  rail: {
    readonly railTopInset?: number;
    readonly railBottomInset?: number;
    readonly railAvailableHeight?: number;
  },
  alignment?: 'start' | 'end',
) {
  const {
    railTopInset: top,
    railBottomInset: bottom,
    railAvailableHeight: height,
  } = rail;
  if (
    !alignment ||
    !actions.length ||
    top === undefined ||
    bottom === undefined ||
    height === undefined ||
    ![top, bottom, height].every(value => Number.isFinite(value) && value >= 0)
  )
    return { top, bottom };
  const span = pageRailSpan(
    actions.length,
    hasSplitPageRailGroups(actions, actions.length),
  );
  const excess = Math.max(0, height - top - bottom - span);
  return alignment === 'start'
    ? { top, bottom: bottom + excess }
    : { top: top + excess, bottom };
}

/** Check the whole bottom row before choosing how to handle insufficient width. */
export function fitsBottomNavigationRow({
  width,
  navigationWidths,
  actionWidths,
  horizontalInsets,
  itemGap,
}: {
  width: number;
  navigationWidths: readonly number[];
  actionWidths: readonly number[];
  horizontalInsets: number;
  itemGap: number;
}): boolean {
  const items = [...navigationWidths, ...actionWidths];
  const dimensions = [width, horizontalInsets, itemGap, ...items];
  if (!dimensions.every(value => Number.isFinite(value) && value >= 0))
    return false;
  const required =
    horizontalInsets +
    items.reduce((total, itemWidth) => total + itemWidth, 0) +
    Math.max(0, items.length - 1) * itemGap;
  return required <= width;
}

/** Allocates one measured segment to the page-action dock and navigation rail. */
export function pageActionRailLayout({
  height,
  top,
  bottom,
  rootTabs,
  navigationCount,
  actionCount,
  actions = [],
  hasContextualBack = false,
  pinContextualBack = false,
  compact = false,
}: {
  height: number;
  top: number;
  bottom: number;
  rootTabs: boolean;
  navigationCount: number;
  actionCount: number;
  actions?: readonly PlacedPageAction[];
  hasContextualBack?: boolean;
  pinContextualBack?: boolean;
  compact?: boolean;
}) {
  const available = Math.max(0, height - top - bottom);
  // The root surface follows the canonical destination count; shared Back gets its own 48pt target and 4pt gap.
  const navHeight = rootTabs
    ? NAVIGATION_ROOT_RAIL_HEIGHT -
      (compact ? 54 : 0) +
      (hasContextualBack ? NAVIGATION_ROOT_BACK_GROUP_HEIGHT : 0)
    : navigationCount * step;
  const pinnedPageStart =
    rootTabs && pinContextualBack && hasContextualBack && actionCount > 0;
  const pageSpace =
    available -
    navHeight -
    (pinnedPageStart ? step - NAVIGATION_ROOT_BACK_GROUP_HEIGHT : 0);
  const railGapCount = rootTabs ? 1 : Math.min(navigationCount, 2);
  const actionSpace = pageSpace - railGapCount * groupGap;
  const maxSingleGroupCapacity = Math.max(
    0,
    Math.floor((actionSpace + NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING) / step),
  );
  const maxDisplayed = Math.min(actionCount, maxSingleGroupCapacity);
  const capacity =
    pageRailSpan(maxDisplayed, hasSplitPageRailGroups(actions, maxDisplayed)) >
    actionSpace
      ? Math.max(0, maxSingleGroupCapacity - 1)
      : maxSingleGroupCapacity;
  const displayed = Math.min(actionCount, capacity);
  const fits = available >= navHeight && (actionCount === 0 || displayed > 0);
  const displayedActionHeight = pageRailSpan(
    displayed,
    hasSplitPageRailGroups(actions, displayed),
  );
  // A fully displayed contextual Back/top action run shares one button pitch.
  const backGap =
    !rootTabs &&
    hasContextualBack &&
    !pinContextualBack &&
    navigationCount === 1 &&
    displayed === actionCount &&
    displayed === actions.length &&
    actions.some(action => action.railAnchor === 'top')
      ? 0
      : groupGap;
  const actionGroupHeight =
    displayed > 0 ? displayedActionHeight + railGapCount * backGap : 0;
  const groupTop = Math.max(
    top,
    height - bottom - navHeight - actionGroupHeight,
  );
  // A pinned root Back spends its existing height at the safe top.
  const pageTopInset = rootTabs
    ? top +
      (pinnedPageStart
        ? step
        : pinContextualBack && hasContextualBack
          ? NAVIGATION_ROOT_BACK_GROUP_HEIGHT
          : 0)
    : navigationCount > 0
      ? groupTop + step + backGap
      : groupTop;
  const pageBottom = pageTopInset + displayedActionHeight;
  return {
    fits,
    capacity,
    pageTopInset,
    pageBottomInset: Math.max(0, height - pageBottom),
    navigationTopInset: rootTabs ? height - bottom - navHeight : groupTop,
  };
}

/** Reserve native toolbar insets and every stack gap before exposing a prefix. */
export function splitMeasuredPageActions<T extends PlacedPageAction>(
  actions: readonly T[],
  widths: readonly number[],
  surfaceWidth: number,
  navigationWidths: readonly number[] = [],
  horizontalInsets = 44,
): PageActionSplit<T> {
  const fits = (values: readonly number[]) =>
    fitsBottomNavigationRow({
      width: surfaceWidth,
      navigationWidths,
      actionWidths: values,
      // Existing page-only layout reserves one extra stack gap at its edge.
      horizontalInsets,
      itemGap: 12,
    });
  if (
    widths.length !== actions.length + 1 ||
    !widths.every(width => Number.isFinite(width) && width >= 0) ||
    !Number.isFinite(surfaceWidth)
  )
    return { visible: [], overflow: actions };
  const actionWidths = widths.slice(0, -1);
  if (fits(actionWidths)) return { visible: actions, overflow: [] };
  const more = widths[widths.length - 1]!;
  const pinned = pinnedActionIndex(actions);
  const kept = pinnedActionSlots(actions) - 2;
  const reserved = pinned < 0 ? [] : [actionWidths[pinned]!];
  const keepsDelete =
    pinned >= 0 && fits([...actionWidths.slice(0, kept), more, ...reserved]);
  // Beside a direct Delete, only the actions before it compete for the rest.
  const tail = keepsDelete ? reserved : [];
  const limit = pinned < 0 ? actions.length : pinned;
  let count = keepsDelete ? kept : 0;
  while (
    count < limit &&
    fits([...actionWidths.slice(0, count + 1), more, ...tail])
  )
    count += 1;
  if (!keepsDelete)
    return { visible: actions.slice(0, count), overflow: actions.slice(count) };
  return {
    visible: [...actions.slice(0, count), actions[pinned]!],
    overflow: actions.filter((_, index) => index >= count && index !== pinned),
    moreIndex: count,
  };
}
