import { useContext } from 'react';
import { useNavigationWindowObservation } from './NavigationGeometryProvider';
import {
  NavigationUnfitRailEscape,
  navigationUnfitRailSlot,
} from './NavigationUnfitRailEscape';
import { NavigationWindowActionAttachment } from './NavigationWindowActionAttachment';
import { useNavigationContentFrame } from './navigationContentFrame';
import { navigationDirectCommitPlan } from './navigationDirectCommitPlan';
import { navigationKeyboardRailActions } from './navigationKeyboardRailActions';
import type { navigationRailPresentation } from './navigationRailPresentation';
import { useBottomActionMenu } from './useBottomActionMenu';
import type { useBottomNavigationRow } from './useBottomNavigationRow';

type MenuBindings = Parameters<typeof useBottomActionMenu>[0];

export function useNavigationBarOverflow({
  routeKey,
  contentKey,
  navigation,
  pages,
  rail,
  row,
  managedBottom,
  chromeCommit,
  keyboardHeight,
  disabled,
  onNavigation,
}: Pick<
  MenuBindings,
  'routeKey' | 'navigation' | 'pages' | 'disabled' | 'onNavigation'
> & {
  contentKey?: string;
  rail: ReturnType<typeof navigationRailPresentation>;
  row: ReturnType<typeof useBottomNavigationRow>;
  managedBottom: boolean;
  chromeCommit?: ReturnType<typeof navigationDirectCommitPlan> | null;
  keyboardHeight: number;
}) {
  const { geometry, readingWindowID, attachedWindowID } =
    useNavigationWindowObservation();
  const { epoch, isCurrent } = useContext(NavigationWindowActionAttachment);
  const frame = useNavigationContentFrame();
  const { rightLayout, keyboardSuspended, pageDock, height, bottomInset } =
    rail;
  const compact = navigationKeyboardRailActions(
    navigation,
    height,
    rightLayout?.railTopInset ?? 0,
    bottomInset ?? 0,
    rightLayout?.physicalRail,
  );
  const physical = rightLayout?.physicalRail === true;
  const side = rightLayout?.railSide ?? 'right';
  const unfit = physical && keyboardSuspended && compact.actions.length === 0;
  // A vanished rail target retires its menu. Only a current attached, settled
  // window may place the escape; stale geometry is never dispatch authority.
  const slot =
    unfit &&
    frame?.side === side &&
    geometry &&
    !geometry.hingeObservationPending &&
    attachedWindowID &&
    attachedWindowID === readingWindowID
      ? navigationUnfitRailSlot(geometry, frame, side, keyboardHeight)
      : undefined;
  const nativeCommit = navigationDirectCommitPlan({
    actions: pages,
    directBottom: managedBottom && row.status === 'ready' ? row.directPage : [],
    railCapacity: pageDock.capacity,
    canUseRail: rightLayout !== undefined && !keyboardSuspended,
    // Never spill an attached rail's pair into a second commit row. An unfit
    // rail exposes its same decisions in the measured escape when feasible.
    ownedOverflow: physical,
  });
  const commit = chromeCommit?.save ? chromeCommit : nativeCommit;
  const readyPages = pages.filter(commit.includes);
  const overflowPages = row.overflowPages.filter(commit.includes);
  const hasOverflow = row.overflowNavigation.length + overflowPages.length > 0;
  const owner = unfit
    ? slot
      ? 'escape'
      : 'unfit'
    : rightLayout
      ? 'rail'
      : 'bottom';
  const hasEscape = Boolean(
    slot && (compact.overflow.length || readyPages.length),
  );
  const showMore = useBottomActionMenu({
    routeKey,
    presentationKey: JSON.stringify([
      epoch,
      contentKey,
      owner,
      rightLayout ? side : null,
    ]),
    isPresentationCurrent: () => isCurrent(epoch),
    navigation,
    pages: readyPages,
    overflowNavigationIds: keyboardSuspended
      ? compact.overflow
      : row.overflowNavigation.map(action => action.id),
    overflowPageIds: keyboardSuspended
      ? readyPages.map(action => action.id)
      : overflowPages.map(action => action.id),
    disabled: disabled || (unfit && !hasEscape),
    onNavigation,
  });
  const escape =
    slot && hasEscape ? (
      <NavigationUnfitRailEscape
        slot={slot}
        disabled={disabled}
        onPress={showMore}
      />
    ) : unfit ? null : undefined;
  return { compact, commit, escape, hasOverflow, showMore };
}
