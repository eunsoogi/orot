import { NavigationPageActionDock } from './NavigationPageActionDock';
import { NavigationBottomPageActions } from './NavigationBottomPageActions';
import { navigationActionBarStyles as styles } from './navigationActionBarStyles';
import type { NavigationSurface } from './NavigationActionBar';
import type { NavigationRouteAction } from './useNavigationPrimaryAction';
import type { useBottomNavigationRow } from './useBottomNavigationRow';
import type { navigationRailPresentation } from './navigationRailPresentation';
import type { navigationDirectCommitPlan } from './navigationDirectCommitPlan';

type Rail = ReturnType<typeof navigationRailPresentation>;

/** The measured host and the visible fallback never publish the same commit action. */
export function pageActionsForPlacement({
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
}: {
  Surface: NavigationSurface;
  taskActions: readonly NavigationRouteAction[];
  commit: ReturnType<typeof navigationDirectCommitPlan>;
  keyboardSuspended: boolean;
  managedBottom: boolean;
  singleRow: boolean;
  row: ReturnType<typeof useBottomNavigationRow>;
  overflow: boolean;
  pageActionsDisabled: boolean;
  isDarkAppearance: boolean;
  showMore: () => void;
  isRightRail: boolean;
  anchorDock: Rail['pageDock'];
  rightLayout: Rail['rightLayout'];
  hasRootTabs: boolean;
  hasContextualBack: boolean;
  railHeight: number;
  routeKey: string;
}) {
  if (keyboardSuspended) return null;
  if (managedBottom) {
    const direct = row.directPage.filter(commit.includes);
    const includeMore = row.includePageMore && overflow;
    return singleRow && (direct.length || includeMore) ? (
      <NavigationBottomPageActions
        actions={direct}
        disabled={pageActionsDisabled}
        height={row.bottomHeight}
        includeMore={includeMore}
        isDarkAppearance={isDarkAppearance}
        onMore={showMore}
        pageWidths={row.pageWidths?.filter((_, index) => {
          const action = row.directPage[index];
          return !action || commit.includes(action);
        })}
        moreWidth={row.moreWidth}
        surface={Surface}
      />
    ) : null;
  }
  const actions = taskActions.filter(commit.includes);
  return actions.length ? (
    <NavigationPageActionDock
      actions={actions}
      capacity={isRightRail ? anchorDock.capacity : 1}
      disabled={pageActionsDisabled}
      isDarkAppearance={isDarkAppearance}
      isRail={isRightRail}
      reserveLeadingAction={!hasRootTabs && !isRightRail && hasContextualBack}
      railAlignment={
        isRightRail && !anchorDock.split
          ? hasRootTabs
            ? 'start'
            : 'end'
          : undefined
      }
      key={routeKey}
      routeKey={routeKey}
      surface={Surface}
      surfaceProps={
        rightLayout
          ? {
              layoutMode: rightLayout.railSide ?? 'right',
              actionPresentationRevision: JSON.stringify(
                actions.map(action => action.registrationRevision),
              ),
              railTopInset: anchorDock.railTopInset,
              railBottomInset: anchorDock.railBottomInset,
              railRightInset: rightLayout.railRightInset,
              railAvailableHeight: railHeight,
              style: styles.railSurface,
            }
          : { layoutMode: 'bottom' }
      }
    />
  ) : null;
}
