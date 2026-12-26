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
import { measuredRailActionDescriptors } from './navigationActionDescriptor';
import { settleNavigationRequest } from './nativeNavigationActions';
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
  physicalShort,
  allowRailEscape = true,
  isRailEscapeCurrent,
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
  physicalShort: boolean;
  allowRailEscape?: boolean;
  isRailEscapeCurrent?: () => boolean;
}) {
  const observation = useNavigationWindowObservation();
  const { geometry, readingWindowID, attachedWindowID } = observation;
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
  const unfit = physical && physicalShort && allowRailEscape;
  // A vanished rail target retires its menu. Only a current attached, settled
  // window may place the escape; stale geometry is never dispatch authority.
  const slot =
    unfit &&
    allowRailEscape &&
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
  const commit =
    !physicalShort && chromeCommit?.save ? chromeCommit : nativeCommit;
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
  const escapeActions = measuredRailActionDescriptors(
    navigation,
    readyPages,
    disabled,
  );
  const hasEscape = Boolean(slot && escapeActions.length);
  const currentEscape = () =>
    isCurrent(epoch) &&
    observation.isReadingCurrent(geometry) &&
    (isRailEscapeCurrent?.() ?? true);
  const showMore = useBottomActionMenu({
    routeKey,
    presentationKey: JSON.stringify([
      epoch,
      contentKey,
      owner,
      rightLayout ? side : null,
    ]),
    isPresentationCurrent: () =>
      isCurrent(epoch) && (owner !== 'escape' || currentEscape()),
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
        actions={escapeActions}
        owner={JSON.stringify([routeKey, contentKey, epoch, side])}
        isCurrent={currentEscape}
        onAction={id => {
          const action = readyPages.find(page => `page:${page.id}` === id);
          if (action) {
            if (!disabled && !action.disabled && !action.busy)
              settleNavigationRequest(Promise.resolve(action.onPress()));
          } else {
            const item = navigation.find(candidate => candidate.id === id);
            if (item && !disabled && !item.disabled && !item.busy)
              onNavigation({ nativeEvent: { id } } as Parameters<
                typeof onNavigation
              >[0]);
          }
        }}
      />
    ) : unfit ? null : undefined;
  return { compact, commit, escape, hasOverflow, showMore };
}
