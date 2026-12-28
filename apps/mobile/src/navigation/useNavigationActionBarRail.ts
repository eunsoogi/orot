import { useContext } from 'react';
import { NavigationCompactChromeContext } from './NavigationTopChrome';
import { NavigationRootLayoutContext } from './navigationRootLayout';
import { destructiveActionLast } from './navigationPinnedAction';
import { navigationRailPresentation } from './navigationRailPresentation';
import { useNavigationShortRail } from './useNavigationShortRail';
import type { NavigationActionBarPresentationProps } from './NavigationActionBarPresentationProps';
import type { NavigationRouteAction } from './useNavigationPrimaryAction';

type RailProps = Pick<
  NavigationActionBarPresentationProps,
  'actionTabKey' | 'actions' | 'keyboardHeight' | 'primaryAction' | 'onAction'
> & {
  readonly pageActions: readonly NavigationRouteAction[];
  readonly pageActionsDisabled: boolean;
  readonly routeKey: string;
};

/** The established owner and its measured short-page presentation are one rail. */
export function useNavigationActionBarRail({
  actionTabKey,
  actions,
  keyboardHeight,
  primaryAction,
  onAction,
  pageActions,
  pageActionsDisabled,
  routeKey,
}: RailProps) {
  const layout = useContext(NavigationRootLayoutContext);
  const chrome = useContext(NavigationCompactChromeContext);
  const registered = primaryAction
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
  const activeTab =
    actionTabKey ??
    actions.find(action => action.rootTab && action.selected)?.id;
  const contextualActionCount = actions.filter(
    action => !action.rootTab && action.id !== 'primary',
  ).length;
  const hasContextualBack = actions.some(action => action.id === 'back');
  const rail = navigationRailPresentation(
    layout,
    keyboardHeight,
    hasRootTabs,
    contextualActionCount,
    registered.length,
    hasContextualBack,
    registered,
    chrome.moveSettings,
  );
  const {
    rightLayout,
    keyboardSuspended,
    pinRightBack,
    pageLayout,
    pageDock: anchorDock,
    height: railHeight,
    bottomInset: railBottomInset,
  } = rail;
  const isRightRail = rightLayout !== undefined;
  // Only the rail above the root tabs grows from its start, where the registered
  // order already holds Delete. Every other layout grows from its end.
  const taskActions =
    isRightRail && hasRootTabs ? registered : destructiveActionLast(registered);
  const laneActions = actions.some(action => action.id === 'primary')
    ? actions.filter(action => action.id !== 'primary')
    : actions;
  const short = useNavigationShortRail({
    rail,
    laneActions,
    taskActions,
    pageActionsDisabled,
    routeKey,
    activeTab,
    onAction,
  });
  return {
    layout,
    chrome,
    rail,
    rightLayout,
    keyboardSuspended,
    pinRightBack,
    pageLayout,
    anchorDock,
    railHeight,
    railBottomInset,
    isRightRail,
    taskActions,
    laneActions,
    hasRootTabs,
    hasContextualBack,
    activeTab,
    short,
  };
}
