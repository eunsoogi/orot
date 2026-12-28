/** What the shared overflow rule reads from a page action. */
export interface PlacedPageAction {
  readonly railAnchor?: 'default' | 'top' | 'bottom';
  readonly destructive?: boolean;
  /** On the first action: it stays direct before a destructive one does. */
  readonly keepDirect?: boolean;
}

/** `moreIndex` is set when More stands before a direct action, not at the end. */
export interface PageActionSplit<T> {
  readonly visible: readonly T[];
  readonly overflow: readonly T[];
  readonly moreIndex?: number;
}

/**
 * The destructive action that needs a fixed place, or -1. An action alone on its
 * screen never competes for room, so it needs no rule.
 */
export function pinnedActionIndex(actions: readonly PlacedPageAction[]) {
  return actions.length > 1
    ? actions.map(action => action.destructive === true).lastIndexOf(true)
    : -1;
}

/** Whether the first action, such as Close, must stay direct ahead of Delete. */
export function keepsFirstAction(actions: readonly PlacedPageAction[]) {
  return actions[0]?.keepDirect === true && !actions[0].destructive;
}

const slots = (keepFirst: boolean) => (keepFirst ? 3 : 2);

/**
 * Slots a layout needs to keep Delete direct in every state: More, Delete and a
 * first action that must stay. It ignores how many actions there are now, because
 * that number changes while the person stays on the screen.
 */
export function pinnedActionSlots(actions: readonly PlacedPageAction[]) {
  return slots(keepsFirstAction(actions));
}

/** Delete, after the first action when that one must stay with it. */
export function pinnedActionIndices(actions: readonly PlacedPageAction[]) {
  const pinned = pinnedActionIndex(actions);
  if (pinned < 0) return [];
  return keepsFirstAction(actions) ? [0, pinned] : [pinned];
}

/**
 * In a layout that grows from its end, the end place belongs to Delete. An action
 * that appears later, such as Undo, joins before it instead of pushing it away.
 */
export function destructiveActionLast<T extends PlacedPageAction>(
  actions: readonly T[],
): readonly T[] {
  const index = pinnedActionIndex(actions);
  return index < 0 || index === actions.length - 1
    ? actions
    : [...actions.filter((_, item) => item !== index), actions[index]!];
}

/**
 * Overflow occupies one slot and preserves the original action order. The other
 * actions go into More first, and More stands next to Delete, never in its place.
 * Without room for that, Delete is in More whenever anything overflows.
 */
export function splitPageActions<T extends PlacedPageAction>(
  actions: readonly T[],
  capacity: number,
  keepFirst = keepsFirstAction(actions),
): PageActionSplit<T> {
  if (actions.length <= capacity) return { visible: actions, overflow: [] };
  const pinned = pinnedActionIndex(actions);
  // Delete already inside the direct prefix keeps its place; More follows it.
  if (pinned >= capacity - 1 && capacity >= slots(keepFirst)) {
    const moreIndex = capacity - 2;
    return {
      visible: [...actions.slice(0, moreIndex), actions[pinned]!],
      overflow: actions.filter(
        (_, index) => index >= moreIndex && index !== pinned,
      ),
      moreIndex,
    };
  }
  const visibleCount = Math.max(0, capacity - 1);
  return {
    visible: actions.slice(0, visibleCount),
    overflow: actions.slice(visibleCount),
  };
}

/** The direct controls in display order, which is also the VoiceOver order. */
export function withMoreAction<T>(
  { visible, overflow, moreIndex = visible.length }: PageActionSplit<T>,
  more: T,
): readonly T[] {
  return overflow.length
    ? [...visible.slice(0, moreIndex), more, ...visible.slice(moreIndex)]
    : visible;
}
