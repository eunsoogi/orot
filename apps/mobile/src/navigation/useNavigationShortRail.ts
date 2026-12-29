import { measuredRailActionDescriptors } from './navigationActionDescriptor';
import { settleNavigationRequest } from './nativeNavigationActions';
import { useNavigationWindowObservation } from './NavigationGeometryProvider';
import { useNavigationContentFrame } from './navigationContentFrame';
import { useMeasuredScrollRail } from './useMeasuredScrollRail';
import { useShortRailMount } from './useShortRailMount';
import type { navigationRailPresentation } from './navigationRailPresentation';
import type {
  NavigationGlassAction,
  NavigationGlassActionEventHandler,
} from './NavigationGlassSurface';
import type { NavigationRouteAction } from './useNavigationPrimaryAction';

/** Keep the current page/Back/tab ownership when its proven physical lane
 * cannot fit all the direct controls at once. A compact header is not a rail. */
export function useNavigationShortRail({
  rail,
  laneActions,
  taskActions,
  pageActionsDisabled,
  routeKey,
  activeTab,
  onAction,
}: {
  readonly rail: ReturnType<typeof navigationRailPresentation>;
  readonly laneActions: readonly NavigationGlassAction[];
  readonly taskActions: readonly NavigationRouteAction[];
  readonly pageActionsDisabled: boolean;
  readonly routeKey: string;
  readonly activeTab?: string;
  readonly onAction: NavigationGlassActionEventHandler;
}) {
  const { rightLayout, keyboardSuspended, pageDock, height, bottomInset } =
    rail;
  const window = useNavigationWindowObservation().geometry?.windowBounds;
  const viewport = useNavigationContentFrame()?.viewportFrame;
  const physical = Boolean(
    rightLayout?.physicalRail &&
    (keyboardSuspended || pageDock.capacity < taskActions.length),
  );
  const descriptors = measuredRailActionDescriptors(
    laneActions,
    taskActions,
    pageActionsDisabled,
  );
  const short = useMeasuredScrollRail(
    physical && rightLayout && window
      ? {
          side: rightLayout.railSide ?? 'right',
          axis: rightLayout.ownedRailAxis,
          top: window.y + rightLayout.railTopInset,
          end: window.y + height - (bottomInset ?? 0),
          viewport,
        }
      : undefined,
    descriptors,
    JSON.stringify([routeKey, activeTab]),
    JSON.stringify(taskActions.map(action => action.registrationRevision)),
  );
  const mount = useShortRailMount(short.plan);
  const ids = new Set(short.plan?.pages.flat());
  const activate: NavigationGlassActionEventHandler = event => {
    const id = event.nativeEvent.id;
    if (!ids.has(id) || !short.isCurrent() || !mount.isMounted()) return;
    const action = taskActions.find(item => `page:${item.id}` === id);
    if (action) {
      if (!pageActionsDisabled && !action.disabled && !action.busy)
        settleNavigationRequest(Promise.resolve(action.onPress()));
    } else {
      const item = laneActions.find(candidate => candidate.id === id);
      if (item && !item.disabled && !item.busy) onAction(event);
    }
  };
  return {
    physical,
    plan: short.plan,
    mount,
    navigation: descriptors.filter(action => ids.has(action.id)),
    onAction: activate,
  };
}
