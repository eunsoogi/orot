import type { NavigationGlassAction } from '../navigation/NavigationGlassSurface';
import { useNavigationWindowObservation } from '../navigation/NavigationGeometryProvider';
import { navigationMoreDescriptor } from '../navigation/navigationActionDescriptor';
import {
  splitPageActions,
  withMoreAction,
} from '../navigation/navigationPinnedAction';
import {
  NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT,
  NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING,
} from '../navigation/navigationRootLayout';
import { useBottomActionMenu } from '../navigation/useBottomActionMenu';
import type { usePhotoViewerRail } from './usePhotoViewerRail';

const more = {
  ...navigationMoreDescriptor(false),
  railAnchor: 'top' as const,
  primary: false,
};

/** Fit actions to the owned axis instead of deciding which screen edge owns them.
 * Overflow uses the existing native menu and its stale-route/disabled guards.
 * When not even one target can fit, the modal keeps its Escape gesture. */
export function useModalRailActions(
  rail: ReturnType<typeof usePhotoViewerRail>,
  actions: readonly NavigationGlassAction[],
  activate: (id: string) => void | Promise<unknown>,
  owner: string,
) {
  const { attachedWindowID } = useNavigationWindowObservation();
  const gap = NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING;
  const capacity = rail
    ? Math.max(
        0,
        Math.floor(
          (rail.height - rail.top - rail.bottom + gap) /
            (NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT + gap),
        ),
      )
    : actions.length;
  // Every modal starts with its Close or Cancel, which must stay direct.
  const split = splitPageActions(actions, capacity, true);
  const { overflow } = split;
  const shown = capacity === 0 ? [] : withMoreAction(split, more);
  const overflowIds = overflow.map(action => action.id);
  const showMore = useBottomActionMenu({
    routeKey: JSON.stringify([
      owner,
      attachedWindowID,
      rail?.side,
      capacity > 0,
      overflowIds,
    ]),
    navigation: [],
    pages: overflow.map(action => ({
      ...action,
      disabled: action.disabled || action.busy,
      onPress: () => activate(action.id),
    })),
    overflowNavigationIds: [],
    overflowPageIds: overflowIds,
    disabled: capacity === 0,
    onNavigation: () => undefined,
  });
  return {
    actions: shown,
    activate(id: string) {
      if (!shown.some(action => action.id === id)) return;
      return id === more.id ? showMore() : activate(id);
    },
  };
}
