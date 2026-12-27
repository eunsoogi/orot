import {
  fitsNavigationRailSegment,
  fitsNavigationRootRail,
  NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT,
  NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING,
  NAVIGATION_ROOT_RAIL_GUTTER,
  NAVIGATION_ROOT_RAIL_WIDTH,
  type NavigationRootLayout,
  type RightNavigationRootLayout,
} from './navigationRootLayout';
import { pageActionRailLayout } from './navigationPageActionLayout';
import {
  splitPageActions,
  type PlacedPageAction,
} from './navigationPinnedAction';
import { navigationRailAnchorInsets } from './navigationRailAnchorLayout';

/** Keyboard occlusion may suspend controls, but must not change window navigation identity. */
export function navigationRailPresentation(
  layout: NavigationRootLayout,
  keyboardHeight: number,
  rootTabs: boolean,
  navigationCount: number,
  actionCount: number,
  hasContextualBack = false,
  actions: readonly PlacedPageAction[] = [],
  compact = false,
) {
  const candidate = layout.placement === 'right' ? layout : undefined;
  const height = candidate
    ? Math.max(0, candidate.windowHeight - keyboardHeight)
    : 0;
  const bottomInset =
    candidate && keyboardHeight > 0
      ? Math.max(
          NAVIGATION_ROOT_RAIL_GUTTER,
          candidate.railBottomInset - keyboardHeight,
        )
      : candidate?.railBottomInset;
  // Reuse exactly the same action and pin inputs for both measured heights.
  // A keyboard frame may mask a real rail, but cannot create a new rail by
  // replacing the nominal bottom safe-area inset with a smaller gutter.
  const allocationAt = (
    rail: RightNavigationRootLayout,
    railHeight: number,
    railBottom: number,
  ) => {
    const navFits = rootTabs
      ? fitsNavigationRootRail(
          railHeight,
          rail.railTopInset,
          railBottom,
          hasContextualBack,
          compact,
        )
      : fitsNavigationRailSegment(
          railHeight,
          rail.railTopInset,
          railBottom,
          navigationCount *
            (NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT +
              NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING),
        );
    const pin = rail.railSide !== 'left' && hasContextualBack;
    const measure = (pinContextualBack: boolean) =>
      pageActionRailLayout({
        height: railHeight,
        top: rail.railTopInset,
        bottom: railBottom,
        rootTabs,
        navigationCount,
        actionCount,
        actions,
        hasContextualBack,
        pinContextualBack,
        compact,
      });
    const pinned = measure(pin);
    if (
      pin &&
      rootTabs &&
      actions.some(action => action.railAnchor === 'top')
    ) {
      const clustered = measure(false);
      const clusterActions = splitPageActions(actions, clustered.capacity);
      const mixed =
        clusterActions.visible.some(action => action.railAnchor === 'top') &&
        (clusterActions.overflow.length > 0 ||
          clusterActions.visible.some(action => action.railAnchor !== 'top'));
      const pinnedDirect = splitPageActions(actions, pinned.capacity).visible
        .length;
      // Keep both groups reachable when fitting the Back neighbor would
      // replace a direct action with More. Use the existing tab/Back group.
      if (
        clustered.fits &&
        mixed &&
        clusterActions.visible.length > pinnedDirect
      ) {
        return { fits: navFits, pageLayout: clustered, pinRightBack: false };
      }
    }
    return {
      fits: navFits && pinned.fits,
      pageLayout: pinned,
      pinRightBack: pin,
    };
  };
  const keyboardOccludes = keyboardHeight > 0;
  const active = candidate && allocationAt(candidate, height, bottomInset ?? 0);
  const nominal =
    candidate && keyboardOccludes
      ? allocationAt(
          candidate,
          candidate.windowHeight,
          candidate.railBottomInset,
        )
      : active;
  const pageLayout = active?.pageLayout;
  const fits = active?.fits === true && nominal?.fits === true;
  // A measured sidebar owns page controls even when a full stack no longer
  // fits. Reuse its compact menu rather than silently allocating a bottom row.
  const keyboardSuspended = Boolean(
    !fits &&
    (candidate?.physicalRail ||
      (!compact && keyboardOccludes && nominal?.fits)),
  );
  const rightLayout = fits || keyboardSuspended ? candidate : undefined;
  // Top and bottom rail anchors split one non-root dock; other layouts keep the legacy frame.
  const pageDock = navigationRailAnchorInsets({
    layout: keyboardSuspended ? undefined : rightLayout,
    height,
    bottomInset,
    hasRootTabs: rootTabs,
    hasContextualBack,
    contextualBackOnly: navigationCount === 1,
    actions,
    legacy: {
      capacity: pageLayout?.capacity ?? 1,
      pageTopInset: pageLayout?.pageTopInset ?? candidate?.railTopInset ?? 0,
      pageBottomInset: pageLayout?.pageBottomInset ?? 0,
    },
  });
  return {
    rightLayout,
    keyboardSuspended,
    pinRightBack: keyboardSuspended
      ? candidate?.railSide !== 'left'
      : active?.pinRightBack === true,
    pageLayout,
    pageDock,
    height: rightLayout ? height : 0,
    bottomInset: rightLayout ? bottomInset : undefined,
  };
}

/** Keep the window-hosted rail wide enough for its trailing inset. */
export function navigationRailFrameStyle(
  layout: RightNavigationRootLayout | undefined,
  height: number,
) {
  return layout
    ? {
        bottom: 0,
        height,
        position: 'absolute' as const,
        ...(layout.railSide === 'left' ? { left: 0 } : { right: 0 }),
        width:
          (layout.railWidth ?? NAVIGATION_ROOT_RAIL_WIDTH) +
          layout.railRightInset,
      }
    : undefined;
}

/** Keep an observed physical side and its separate Back anchor through host adaptation. */
export function navigationRailSurfaceProps(
  layout: RightNavigationRootLayout | undefined,
  height: number,
  bottomInset: number | undefined,
  topInset: number | undefined,
  showBack: boolean,
) {
  if (!layout) return { layoutMode: 'bottom' as const };
  return {
    layoutMode: layout.railSide ?? ('right' as const),
    railBottomInset: bottomInset,
    railRightInset: layout.railRightInset,
    railTopInset: topInset ?? layout.railTopInset,
    railBackTopInset:
      layout.railSide !== 'left' && showBack ? layout.railTopInset : undefined,
    railAvailableHeight: height,
  };
}
