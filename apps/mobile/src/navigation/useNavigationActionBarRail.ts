import { useContext } from 'react';
import { NavigationCompactChromeContext } from './NavigationTopChrome';
import { measuredRailActionDescriptors } from './navigationActionDescriptor';
import { settleNavigationRequest } from './nativeNavigationActions';
import { useNavigationWindowObservation } from './NavigationGeometryProvider';
import { useNavigationContentFrame } from './navigationContentFrame';
import { useMeasuredScrollRail } from './useMeasuredScrollRail';
import { useShortRailMount } from './useShortRailMount';
import { navigationRailPresentation } from './navigationRailPresentation';
import { NavigationRootLayoutContext } from './navigationRootLayout';
import type { NavigationActionBarPresentationProps } from './NavigationActionBarPresentationProps';
import type { NavigationRouteAction } from './useNavigationPrimaryAction';

type RailProps = Pick<
  NavigationActionBarPresentationProps,
  'actionTabKey' | 'actions' | 'keyboardHeight' | 'onAction' | 'primaryAction'
> & {
  readonly pageActions: readonly NavigationRouteAction[];
  readonly pageActionsDisabled: boolean;
  readonly routeKey: string;
};

/** Root rail geometry and its actual mounted-action owner are one state. */
export function useNavigationActionBarRail({
  actionTabKey,
  actions,
  keyboardHeight,
  onAction,
  primaryAction,
  pageActions,
  pageActionsDisabled,
  routeKey,
}: RailProps) {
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
    taskActions.length,
    hasContextualBack,
    taskActions,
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
  const laneActions = actions.some(action => action.id === 'primary')
    ? actions.filter(action => action.id !== 'primary')
    : actions;
  const window = useNavigationWindowObservation().geometry?.windowBounds;
  const viewport = useNavigationContentFrame()?.viewportFrame;
  const physicalShort = Boolean(
    rightLayout?.physicalRail &&
    (keyboardSuspended || anchorDock.capacity < taskActions.length),
  );
  const shortActions = measuredRailActionDescriptors(
    laneActions,
    taskActions,
    pageActionsDisabled,
  );
  const short = useMeasuredScrollRail(
    physicalShort && rightLayout && window
      ? {
          side: rightLayout.railSide ?? 'right',
          axis: rightLayout.ownedRailAxis,
          top: window.y + rightLayout.railTopInset,
          end: window.y + railHeight - (railBottomInset ?? 0),
          viewport,
        }
      : undefined,
    shortActions,
    JSON.stringify([
      routeKey,
      activeTab,
      taskActions.map(action => action.registrationRevision),
    ]),
  );
  const shortMount = useShortRailMount(short.plan);
  const shortIds = new Set(short.plan?.pages.flat());
  const shortAction = (event: Parameters<typeof onAction>[0]) => {
    const id = event.nativeEvent.id;
    if (!shortIds.has(id) || !short.isCurrent()) return;
    const action = taskActions.find(candidate => `page:${candidate.id}` === id);
    if (!action) return onAction(event);
    if (!pageActionsDisabled && !action.disabled && !action.busy)
      settleNavigationRequest(Promise.resolve(action.onPress()));
  };
  return {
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
    short: {
      physical: physicalShort,
      plan: short.plan,
      mount: shortMount,
      navigation: shortActions.filter(action => shortIds.has(action.id)),
      onAction: shortAction,
    },
  };
}
