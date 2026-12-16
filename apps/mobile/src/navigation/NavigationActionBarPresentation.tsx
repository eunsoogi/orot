import { navigationKeyboardRailActions } from './navigationKeyboardRailActions';
import { useContext } from 'react';
import { NavigationCompactChromeContext } from './NavigationTopChrome';
import { Platform } from 'react-native';
import { NavigationGlassSurface } from './NavigationGlassSurface';
import { navigationActionBarStyles as styles } from './navigationActionBarStyles';
import { NavigationRootLayoutContext } from './navigationRootLayout';
import {
  NavigationSurfacePosition,
  NavigationRailBackPosition,
} from './NavigationSurfacePosition';
import { pageActionsForPlacement } from './navigationActionBarPagePlacement';
import { NavigationCommitControls } from './NavigationCommitControls';
import { navigationDirectCommitPlan } from './navigationDirectCommitPlan';
import { useBottomNavigationRow } from './useBottomNavigationRow';
import { useBottomActionMenu } from './useBottomActionMenu';
import { NavigationBarHost } from './NavigationBarHost';
import {
  navigationRailFrameStyle,
  navigationRailSurfaceProps,
  navigationRailPresentation,
} from './navigationRailPresentation';
import { useNavigationAllocationObservation } from './useNavigationAllocationObservation';
import type { NavigationActionBarPresentationProps } from './NavigationActionBarPresentationProps';
export function NavigationActionBarPresentation({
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
  const layout = useContext(NavigationRootLayoutContext);
  const chrome = useContext(NavigationCompactChromeContext);
  const taskActions = primaryAction
    ? [
        ...pageActions,
        {
          ...primaryAction,
          id: 'primary',
          disabled:
            primaryAction.disabled ||
            actions.find(action => action.id === 'primary')?.disabled,
        },
      ]
    : pageActions;
  const hasRootTabs = actions.some(action => action.rootTab);
  const contextualActionCount = actions.filter(
    action => !action.rootTab && action.id !== 'primary',
  ).length;
  const hasContextualBack = actions.some(action => action.id === 'back');
  const {
    rightLayout,
    keyboardSuspended,
    pageLayout,
    pageDock: anchorDock,
    height: railHeight,
    bottomInset: railBottomInset,
  } = navigationRailPresentation(
    layout,
    keyboardHeight,
    hasRootTabs,
    contextualActionCount,
    taskActions.length,
    hasContextualBack,
    taskActions,
    chrome.moveSettings,
  );
  const isRightRail = rightLayout !== undefined;
  const laneActions = actions.some(action => action.id === 'primary')
    ? actions.filter(action => action.id !== 'primary')
    : actions;
  const compactRail = navigationKeyboardRailActions(
    laneActions,
    railHeight,
    rightLayout?.railTopInset ?? 0,
    railBottomInset ?? 0,
  );
  const hasSurface =
    !chrome.moveSettings || Boolean(actions.length + taskActions.length);
  const managedBottom =
    hasSurface &&
    !isRightRail &&
    Platform.OS === 'ios' &&
    Surface === NavigationGlassSurface;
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
  const nativeCommit = navigationDirectCommitPlan({
    actions: taskActions,
    directBottom: managedBottom && row.status === 'ready' ? row.directPage : [],
    railCapacity: anchorDock.capacity,
    canUseRail: isRightRail && !keyboardSuspended,
  });
  const commit = chrome.commit?.save ? chrome.commit : nativeCommit;
  const overflowPages = row.overflowPages.filter(commit.includes);
  const overflow = row.overflowNavigation.length + overflowPages.length > 0;
  const showMore = useBottomActionMenu({
    routeKey,
    navigation: laneActions,
    pages: taskActions.filter(commit.includes),
    overflowNavigationIds: keyboardSuspended
      ? compactRail.overflow
      : row.overflowNavigation.map(action => action.id),
    overflowPageIds: keyboardSuspended
      ? taskActions.filter(commit.includes).map(action => action.id)
      : overflowPages.map(action => action.id),
    disabled: pageActionsDisabled,
    onNavigation: onAction,
  });
  const singleRow = managedBottom && row.status === 'ready';
  const navWidth = row.plan?.navWidth ?? 0;
  const pageWidth = row.plan?.pageWidth ?? 0;
  const pageLeft = row.plan?.pageLeft ?? 0;
  const displayedNavigation = keyboardSuspended
    ? compactRail.actions
    : singleRow
      ? hasRootTabs && !row.plan?.centeredRoot && overflow
        ? [
            ...row.directNavigation,
            { ...row.more, disabled: pageActionsDisabled },
          ]
        : row.directNavigation
      : laneActions;
  const railFrameStyle = navigationRailFrameStyle(rightLayout, railHeight);
  const surfaceTestID =
    Surface === NavigationGlassSurface && Platform.OS === 'ios'
      ? 'navigation-bar-native-surface'
      : 'navigation-bar-fallback';
  const showRailBack = displayedNavigation.some(action => action.id === 'back');
  const railProps = navigationRailSurfaceProps(
    rightLayout,
    railHeight,
    railBottomInset,
    keyboardSuspended ? undefined : pageLayout?.navigationTopInset,
    showRailBack,
  );
  const hostStyle = isRightRail
    ? [styles.railHost, railFrameStyle]
    : styles.safeArea;
  const pageDock = pageActionsForPlacement({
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
    routeKey,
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
        actions={displayedNavigation}
        onAction={event =>
          event.nativeEvent.id === 'navigation-overflow'
            ? showMore()
            : onAction(event)
        }
        testID={isRightRail ? 'navigation-right-rail' : surfaceTestID}
        style={isRightRail ? styles.railSurface : undefined}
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
  const { status: hosting } = row;
  const status =
    hosting === 'pending' || hosting === 'unfit' ? hosting : undefined;
  return (
    <NavigationBarHost
      hasRootTabs={hasRootTabs}
      centeredRoot={row.plan?.centeredRoot}
      pageLeft={pageLeft}
      hostStyle={hostStyle}
      isRightRail={isRightRail}
      keyboardVisible={keyboardVisible}
      pageDock={pageDock}
      commitFallback={
        <NavigationCommitControls
          {...commit}
          reason={chrome.commit?.reason ?? commit.reason}
          disabled={pageActionsDisabled}
          railSide={rightLayout?.railSide}
          railWidth={railFrameStyle?.width}
        />
      }
      pageWidth={pageWidth}
      safeAreaHandledByParent={safeAreaHandledByParent}
      singleRow={singleRow}
      surfacePosition={hasSurface ? surfacePosition : null}
      status={status}
    />
  );
}
