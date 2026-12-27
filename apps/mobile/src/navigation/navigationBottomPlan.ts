import type { NavigationGlassAction } from './NavigationGlassSurface';
import { NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT } from './navigationRootLayout';

/** Keeps primary controls direct and moves only remaining controls into More. */
export function navigationBottomPlan({
  width,
  navigation,
  navigationWidths,
  pageWidths,
  moreWidth,
  primaryPageIndices = [],
  pinnedPageIndices = [],
  preferCenteredRoot = false,
}: {
  width: number;
  navigation: readonly NavigationGlassAction[];
  navigationWidths: readonly number[];
  pageWidths: readonly number[];
  moreWidth: number;
  primaryPageIndices?: readonly number[];
  /** Delete, after a first action that must stay with it. Whether they are direct
   * depends on the width alone, never on how many other actions there are. */
  pinnedPageIndices?: readonly number[];
  preferCenteredRoot?: boolean;
}) {
  const dimensions = [width, moreWidth, ...navigationWidths, ...pageWidths];
  if (
    navigationWidths.length !== navigation.length ||
    !dimensions.every(value => Number.isFinite(value) && value > 0) ||
    [...navigationWidths, ...pageWidths, moreWidth].some(value => value < 44)
  )
    return null;
  const root = navigation.some(action => action.rootTab);
  const rowWidth = Math.max(0, width - 16);
  // Root tabs previously divided the full bar equally. Keep that hit width
  // when fewer destinations share the bar with page controls or More.
  const onlyRootTabs = root && navigation.every(action => action.rootTab);
  const baselineWidth = (maximum: number) =>
    root && navigation.length
      ? Math.max(
          0,
          Math.min(
            maximum,
            (rowWidth - 32 - Math.max(0, navigation.length - 1) * 4) /
              navigation.length,
          ),
        )
      : 0;
  const rootOnly = onlyRootTabs && pageWidths.length === 0;
  const baseline = baselineWidth(rootOnly ? 54 : Infinity);
  const allNavigation = navigation.map((_, index) => index);
  const allPages = pageWidths.map((_, index) => index);
  const geometry = (
    nav: readonly number[],
    pages: readonly number[],
    overflow: boolean,
    centeredRoot?: 'beside' | 'above',
  ) => {
    const navOverflow = root && overflow && !centeredRoot;
    const pageOverflow = overflow && !navOverflow;
    const navCount = nav.length + (navOverflow ? 1 : 0);
    const rootSlot = root
      ? Math.max(
          centeredRoot ? baselineWidth(54) : baseline,
          ...navigationWidths,
          navOverflow ? moreWidth : 0,
        )
      : 0;
    const navWidth = root
      ? 32 + rootSlot * navCount + Math.max(0, navCount - 1) * 4
      : rowWidth;
    const pageCount = pages.length + (pageOverflow ? 1 : 0);
    const pageWidth = pageCount
      ? 4 +
        pageCount * 12 +
        pages.reduce((sum, index) => sum + pageWidths[index]!, 0) +
        (pageOverflow
          ? centeredRoot
            ? NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT
            : moreWidth
          : 0)
      : 0;
    const back = nav.find(index => navigation[index]?.id === 'back');
    const home = nav.find(index => navigation[index]?.id === 'home');
    const left = 16 + (back === undefined ? 0 : navigationWidths[back]!);
    const right = 16 + (home === undefined ? 0 : navigationWidths[home]!);
    const remaining = rowWidth - left - right - 8 - pageWidth;
    return {
      navWidth,
      pageWidth,
      centeredRoot,
      // Keep the page controls at the trailing edge, leaving room for Home when present.
      pageLeft: left + 4 + Math.max(0, remaining),
      fits: root
        ? centeredRoot === 'above'
          ? navWidth <= rowWidth + 0.01 && pageWidth <= rowWidth + 0.01
          : centeredRoot === 'beside'
            ? navWidth + 2 * (pageWidth + 8) <= rowWidth + 0.01
            : navWidth + (pageCount ? pageWidth + 8 : 0) <= rowWidth + 0.01
        : pageCount === 0
          ? left + right <= rowWidth
          : remaining >= 0,
    };
  };
  const pinned = pinnedPageIndices.length > 0;
  const deleteIndex = pinnedPageIndices.at(-1);
  // Explicit primary actions stay direct ahead of Delete.
  const kept = [...new Set([...primaryPageIndices, ...pinnedPageIndices])];
  // A collision with the page group never changes a stock-fit root capsule.
  if (preferCenteredRoot && onlyRootTabs && allPages.length > 0) {
    const fitsRow = (
      pages: readonly number[],
      overflow: boolean,
      row: 'beside' | 'above',
    ) => geometry(allNavigation, pages, overflow, row).fits;
    if (fitsRow([], false, 'above')) {
      // Delete keeps its row too: a further action goes into More instead of
      // raising the whole group.
      const pinnedRow = pinned
        ? (['beside', 'above'] as const).find(row => fitsRow(kept, true, row))
        : undefined;
      const row =
        pinnedRow ??
        (!pinned && fitsRow(allPages, false, 'beside') ? 'beside' : 'above');
      if (pinned === Boolean(pinnedRow) && fitsRow(allPages, false, row)) {
        return {
          ...geometry(allNavigation, allPages, false, row),
          navigationIndices: allNavigation,
          pageIndices: allPages,
          overflowNavigation: [],
          overflowPages: [],
        };
      }
      const pages = pinnedRow ? [...kept] : [];
      for (const index of new Set([...primaryPageIndices, ...allPages])) {
        if (
          allPages.includes(index) &&
          !pages.includes(index) &&
          (pinnedRow || index !== deleteIndex) &&
          fitsRow([...pages, index], true, row)
        )
          pages.push(index);
      }
      pages.sort((left, right) => left - right);
      return {
        ...geometry(allNavigation, pages, true, row),
        navigationIndices: allNavigation,
        pageIndices: pages,
        overflowNavigation: [],
        overflowPages: allPages.filter(index => !pages.includes(index)),
      };
    }
  }
  const selected = navigation.findIndex(
    action => action.rootTab && action.selected,
  );
  const back = navigation.findIndex(action => action.id === 'back');
  const requiredNavigation = root
    ? selected >= 0
      ? [selected]
      : allNavigation.slice(0, 1)
    : back >= 0
      ? [back]
      : [];
  const keepsPinned = pinned && geometry(requiredNavigation, kept, true).fits;
  const full = geometry(allNavigation, allPages, false);
  const direct = full.fits
    ? {
        ...full,
        navigationIndices: allNavigation,
        pageIndices: allPages,
        overflowNavigation: [],
        overflowPages: [],
      }
    : null;
  if (direct && keepsPinned === pinned) return direct;

  const visibleNavigation = [...requiredNavigation];
  const visiblePages = keepsPinned
    ? kept
    : [...new Set(primaryPageIndices)].filter(index =>
        allPages.includes(index),
      );
  if (!visiblePages.length && allPages.length) visiblePages.push(0);
  // On a root row, More can retain ordinary page actions when the selected tab
  // and a direct page action cannot both fit; explicit primary actions stay direct.
  if (
    root &&
    primaryPageIndices.length === 0 &&
    !geometry(visibleNavigation, visiblePages, true).fits
  )
    visiblePages.length = 0;
  if (!geometry(visibleNavigation, visiblePages, true).fits) return direct;
  // Without room beside More, Delete stays in More in every state.
  const pageOrder = keepsPinned
    ? allPages
    : allPages.filter(index => index !== deleteIndex);
  const candidates = [
    ...allNavigation
      .filter(
        index =>
          !requiredNavigation.includes(index) &&
          navigation[index]?.id === 'home',
      )
      .map(index => ({ kind: 'navigation' as const, index })),
    ...pageOrder
      .filter(index => !visiblePages.includes(index))
      .map(index => ({ kind: 'page' as const, index })),
    ...allNavigation
      .filter(
        index =>
          !requiredNavigation.includes(index) &&
          navigation[index]?.id !== 'home',
      )
      .map(index => ({ kind: 'navigation' as const, index })),
  ];
  for (const candidate of candidates) {
    const nav =
      candidate.kind === 'navigation'
        ? [...visibleNavigation, candidate.index]
        : visibleNavigation;
    const pages =
      candidate.kind === 'page'
        ? [...visiblePages, candidate.index]
        : visiblePages;
    if (geometry(nav, pages, true).fits) {
      if (candidate.kind === 'navigation')
        visibleNavigation.push(candidate.index);
      else visiblePages.push(candidate.index);
    }
  }
  visibleNavigation.sort((a, b) => a - b);
  visiblePages.sort((a, b) => a - b);
  return {
    ...geometry(visibleNavigation, visiblePages, true),
    navigationIndices: visibleNavigation,
    pageIndices: visiblePages,
    overflowNavigation: allNavigation.filter(
      index => !visibleNavigation.includes(index),
    ),
    overflowPages: allPages.filter(index => !visiblePages.includes(index)),
  };
}
