import { useContext } from 'react';
import { pageActionRailLayout } from './navigationPageActionLayout';
import { NavigationRootLayoutContext } from './navigationRootLayout';
import { useNavigationActionPlacement } from './useNavigationActionPlacement';

/** Keep actions registered on either observed Duo edge. When the rail cannot
 * hold the whole group, the shared host owns More or its necessary fallback. */
export function useNavigationPageRailCapacity({
  actionCount,
  rootTabs,
  hasContextualBack = !rootTabs,
  floatWithoutRail,
}: {
  readonly actionCount: number;
  readonly rootTabs: boolean;
  readonly hasContextualBack?: boolean;
  readonly floatWithoutRail?: Parameters<
    typeof useNavigationActionPlacement
  >[0];
}) {
  const placement = useNavigationActionPlacement(floatWithoutRail);
  const layout = useContext(NavigationRootLayoutContext);
  if (placement !== 'contextual')
    return { admitted: false as const, capacity: 0, side: undefined };
  // An unresolved startup still uses the contextual host until geometry settles.
  if (layout.placement !== 'right')
    return { admitted: true as const, capacity: 0, side: undefined };
  const side = layout.railSide ?? 'right';
  const { capacity } = pageActionRailLayout({
    height: layout.windowHeight,
    top: layout.railTopInset,
    bottom: layout.railBottomInset,
    rootTabs,
    navigationCount: hasContextualBack ? 1 : 0,
    hasContextualBack,
    actionCount,
    pinContextualBack: side === 'right' && hasContextualBack,
  });
  return { admitted: true as const, capacity, side };
}
