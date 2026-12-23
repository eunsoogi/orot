import { useNavigationActionBarRail } from './useNavigationActionBarRail';
import { NavigationGlassSurface } from './NavigationGlassSurface';
import { navigationActionBarStyles as styles } from './navigationActionBarStyles';
import {
  NavigationSurfacePosition,
  NavigationRailBackPosition,
} from './NavigationSurfacePosition';
import { pageActionsForPlacement } from './navigationActionBarPagePlacement';
import { navigationCommitFallback } from './NavigationCommitControls';
import { useBottomNavigationRow } from './useBottomNavigationRow';
import { useNavigationBarOverflow } from './useNavigationBarOverflow';
import { NavigationBarHost } from './NavigationBarHost';
import { usePendingNavigationDock } from './NavigationPendingFloatingDock';
import {
  navigationRailFrameStyle,
  navigationRailSurfaceProps,
} from './navigationRailPresentation';
import { useNavigationAllocationObservation } from './useNavigationAllocationObservation';
import * as railSurface from './navigationRailActionProps';
import type { NavigationActionBarPresentationProps } from './NavigationActionBarPresentationProps';
export function NavigationActionBarPresentation({
  actionTabKey,
  actions,
  bottomActions,
  fallbackRailBack,
  isDarkAppearance,
  keyboardHeight,
  keyboardVisible,
  onAction,
  primaryAction,
  pageActions = [],
  pageActionsDisabled = false,
  routeKey = 'navigation',
  reclaimRootTabInset,
  safeAreaHandledByParent,
  surface: Surface = NavigationGlassSurface,
  availableWidthOverride,
}: NavigationActionBarPresentationProps) {
  const {
    layout,
    chrome,
    taskActions,
    hasRootTabs,
    activeTab,
    hasContextualBack,
    rail,
    rightLayout,
    keyboardSuspended,
    pinRightBack,
    pageLayout,
    anchorDock,
    railHeight,
    railBottomInset,
    isRightRail,
    laneActions,
    short,
  } = useNavigationActionBarRail({
    actionTabKey,
    actions,
    keyboardHeight,
    onAction,
    primaryAction,
    pageActions,
    pageActionsDisabled,
    routeKey,
  });
  const hasSurface =
    !chrome.moveSettings || Boolean(actions.length + taskActions.length);
  const pendingCompactDock = chrome.awaitingTopAperture && !isRightRail;
  const pending = usePendingNavigationDock({
    enabled: pendingCompactDock,
    navigation: laneActions,
    actions: taskActions,
    disabled: pageActionsDisabled,
    onAction,
  });
  const managedBottom =
    hasSurface &&
    !isRightRail &&
    !pendingCompactDock &&
    railSurface.isNative(Surface);
  const row = useBottomNavigationRow({
    actions: laneActions,
    taskActions,
    enabled: managedBottom,
    hasRootTabs,
    availableWidthOverride,
  });
  useNavigationAllocationObservation({
    layout,
    keyboardHeight,
    keyboardVisible,
    hasRootTabs,
    pageCount: taskActions.length,
    pageLayout,
    isRightRail,
    bottomStatus: row.status,
  });
  const {
    compact,
    commit,
    escape,
    hasOverflow: overflow,
    showMore,
  } = useNavigationBarOverflow({
    routeKey,
    navigation: laneActions,
    pages: taskActions,
    rail,
    row,
    managedBottom,
    chromeCommit: chrome.commit,
    keyboardHeight,
    disabled: pageActionsDisabled,
    onNavigation: onAction,
    physicalShort: short.physical,
    allowRailEscape: !short.plan || short.mount.rejected,
    isRailEscapeCurrent: () => !short.plan || short.mount.isRejected(),
  });
  const singleRow = managedBottom && row.status === 'ready';
  const { navWidth = 0, pageWidth = 0, pageLeft = 0 } = row.plan ?? {};
  const displayedNavigation = keyboardSuspended
    ? compact.actions
    : singleRow
      ? hasRootTabs && !row.plan?.centeredRoot && overflow
        ? [
            ...row.directNavigation,
            {
              ...row.more,
              disabled: pageActionsDisabled,
              paused: pageActionsDisabled,
            },
          ]
        : row.directNavigation
      : laneActions;
  const railFrameStyle = navigationRailFrameStyle(rightLayout, railHeight);
  const actualNavigation = short.physical
    ? short.navigation
    : displayedNavigation;
  const showRailBack = actualNavigation.some(action => action.id === 'back');
  const railProps = navigationRailSurfaceProps(
    rightLayout,
    railHeight,
    railBottomInset,
    keyboardSuspended ? undefined : pageLayout?.navigationTopInset,
    showRailBack && pinRightBack,
  );
  const hostStyle = isRightRail
    ? [styles.railHost, railFrameStyle]
    : [styles.safeArea, pending.insets];
  const pageDock = short.physical
    ? null
    : pendingCompactDock
      ? pending.dock
      : pageActionsForPlacement({
          Surface,
          taskActions,
          commit,
          keyboardSuspended,
          managedBottom,
          singleRow,
          row,
          overflow,
          pageActionsDisabled,
          isDarkAppearance,
          showMore,
          isRightRail,
          anchorDock,
          rightLayout,
          hasRootTabs,
          hasContextualBack,
          railHeight,
          routeKey: activeTab ? routeKey + ':' + activeTab : routeKey,
        });
  const surfacePosition = (
    <NavigationSurfacePosition
      reclaimRootTabInset={
        reclaimRootTabInset &&
        !isRightRail &&
        (!pageDock || Boolean(row.plan?.centeredRoot))
      }
      style={
        isRightRail ? styles.fill : singleRow ? { width: navWidth } : undefined
      }
    >
      <Surface
        key={routeKey}
        clearChrome
        {...railSurface.navigationRailActionProps(
          actualNavigation,
          short.physical ? short.onAction : onAction,
          showMore,
          isRightRail
            ? 'navigation-right-rail'
            : railSurface.surfaceTestID(Surface),
        )}
        style={isRightRail ? styles.railSurface : undefined}
        scrollRailPlan={short.plan}
        shortRailMount={short.plan ? short.mount : undefined}
        bottomHeight={managedBottom ? row.navigationHeight : undefined}
        pageMetricsRequest={row.measurement}
        onPageMetrics={managedBottom ? row.onMetrics : undefined}
        {...railProps}
      >
        {isRightRail ? (
          <NavigationRailBackPosition
            insets={railProps}
            showBack={showRailBack}
          >
            {fallbackRailBack}
          </NavigationRailBackPosition>
        ) : (
          bottomActions
        )}
      </Surface>
    </NavigationSurfacePosition>
  );
  const showNativeSurface = hasSurface && !pending.ownsNavigation;
  const status =
    row.status === 'pending' || row.status === 'unfit' ? row.status : undefined;
  return (
    <NavigationBarHost
      hasRootTabs={hasRootTabs}
      centeredRoot={row.plan?.centeredRoot}
      pageLeft={pageLeft}
      hostStyle={hostStyle}
      isRightRail={isRightRail}
      keyboardVisible={keyboardVisible}
      pageDock={pageDock}
      commitFallback={navigationCommitFallback({
        pendingCompactDock,
        physicalShort: short.physical,
        escape,
        ...commit,
        reason: chrome.commit?.reason ?? commit.reason,
        disabled: pageActionsDisabled,
        railSide: rightLayout?.railSide,
        railWidth: railFrameStyle?.width,
      })}
      pageWidth={pageWidth}
      safeAreaHandledByParent={safeAreaHandledByParent}
      singleRow={singleRow}
      surfacePosition={showNativeSurface ? surfacePosition : null}
      status={status}
    />
  );
}
