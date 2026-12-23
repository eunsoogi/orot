import { useContext, useLayoutEffect, useRef } from 'react';
import { NavigationWindowActionAttachment } from '../navigation/NavigationWindowActionAttachment';
import type { NavigationGlassAction } from '../navigation/NavigationGlassSurface';
import {
  useIsNavigationModalPresenterDetached,
  useNavigationWindowObservation,
} from '../navigation/NavigationGeometryProvider';
import {
  NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT,
  NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING,
} from '../navigation/navigationRootLayout';
import { useMeasuredScrollRail } from '../navigation/useMeasuredScrollRail';
import { useShortRailMount } from '../navigation/useShortRailMount';
import type { usePhotoViewerRail } from './usePhotoViewerRail';

/** A modal keeps the measured rail even if its remaining interval fits only a
 * subset. The same direct controls become scrollable rather than moving up. */
export function useModalRailActions(
  rail: ReturnType<typeof usePhotoViewerRail>,
  actions: readonly NavigationGlassAction[],
  activate: (id: string) => void | Promise<unknown>,
  owner: string,
) {
  const { geometry, isReadingCurrent } = useNavigationWindowObservation();
  const detached = useIsNavigationModalPresenterDetached();
  const { epoch, isCurrent } = useContext(NavigationWindowActionAttachment);
  const committed = useRef<object | undefined>(undefined);
  const render = {};
  useLayoutEffect(() => {
    committed.current = render;
    return () => {
      if (committed.current === render) committed.current = undefined;
    };
  });
  const canActivate = () =>
    !detached &&
    committed.current === render &&
    isCurrent(epoch) &&
    (Boolean(rail) || geometry === null || isReadingCurrent(geometry));
  const spacing = NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING;
  const required =
    actions.length * NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT +
    Math.max(0, actions.length - 1) * spacing;
  const narrow = Boolean(
    rail && rail.height - rail.top - rail.bottom < required,
  );
  const viewport = geometry?.viewportBounds ?? geometry?.windowBounds;
  const scroll = useMeasuredScrollRail(
    rail && viewport && narrow
      ? {
          side: rail.side,
          axis: rail.ownedAxis,
          viewport,
          top: viewport.y + rail.top,
          end: viewport.y + rail.height - rail.bottom,
        }
      : undefined,
    actions,
    owner,
  );
  const visible = narrow ? new Set(scroll.plan?.pages.flat()) : undefined;
  const shown = detached
    ? []
    : visible
      ? actions.filter(action => visible.has(action.id))
      : actions;
  const mount = useShortRailMount(scroll.plan);
  const ownsAction = (id: string) =>
    Boolean(rail && shown.some(action => action.id === id));
  return {
    actions: shown,
    canActivate,
    detached,
    scrollRailPlan: scroll.plan,
    shortRailMount: scroll.plan ? mount : undefined,
    // Keep a pending rail exclusive. Escape requires an independent safe
    // body slot and either an absent control or a rejected actual host.
    keepsRailAction: (id: string) => ownsAction(id) && !mount.rejected,
    isRailEscapeCurrent: (id: string) =>
      canActivate() && (!ownsAction(id) || mount.isRejected()),
    activate(id: string) {
      const action = shown.find(candidate => candidate.id === id);
      if (
        !canActivate() ||
        !action ||
        action.disabled ||
        action.busy ||
        (narrow && !scroll.isCurrent())
      )
        return;
      return activate(id);
    },
  };
}
