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
import { navigationRailAnchorInsets } from './navigationRailAnchorLayout';

/** Keyboard occlusion may suspend controls, but must not change window navigation identity. */
export function navigationRailPresentation(
  layout: NavigationRootLayout,
  keyboardHeight: number,
  rootTabs: boolean,
  navigationCount: number,
  actionCount: number,
  hasContextualBack = false,
  actions: readonly { railAnchor?: 'default' | 'top' | 'bottom' }[] = [],
  compact = false,
) {
  const candidate = layout.placement === 'right' ? layout : undefined;
  const height = candidate
    ? Math.max(0, candidate.windowHeight - keyboardHeight)
    : 0;
  const bottomInset =
    candidate && keyboardHeight > 0
      ? NAVIGATION_ROOT_RAIL_GUTTER
      : candidate?.railBottomInset;
  const navFits = candidate
    ? rootTabs
      ? fitsNavigationRootRail(
          height,
          candidate.railTopInset,
          bottomInset ?? 0,
          hasContextualBack,
          compact,
        )
      : fitsNavigationRailSegment(
          height,
          candidate.railTopInset,
          bottomInset ?? 0,
          navigationCount *
            (NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT +
              NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING),
        )
    : false;
  const pageLayout = candidate
    ? pageActionRailLayout({
        height,
        top: candidate.railTopInset,
        bottom: bottomInset ?? 0,
        rootTabs,
        navigationCount,
        actionCount,
        hasContextualBack,
        pinContextualBack: candidate.railSide !== 'left' && hasContextualBack,
        compact,
      })
    : undefined;
  const fits = navFits && pageLayout?.fits === true;
  // A genuine compact window still falls back normally. Only an otherwise
  // usable rail can be retained while the transient keyboard covers it.
  const keyboardSuspended = Boolean(
    !compact &&
    candidate &&
    keyboardHeight > 0 &&
    !fits &&
    pageActionRailLayout({
      height: candidate.windowHeight,
      top: candidate.railTopInset,
      bottom: candidate.railBottomInset,
      rootTabs,
      navigationCount,
      actionCount,
      hasContextualBack,
    }).fits,
  );
  const rightLayout = fits || keyboardSuspended ? candidate : undefined;
  // Top and bottom rail anchors split one non-root dock; other layouts keep the legacy frame.
  const pageDock = navigationRailAnchorInsets({
    layout: keyboardSuspended ? undefined : rightLayout,
    height,
    bottomInset,
    hasRootTabs: rootTabs,
    hasContextualBack,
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
