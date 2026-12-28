import { navigationText } from '../i18n/navigation';
import type { NavigationGlassAction } from './NavigationGlassSurface';
import type { NavigationRouteAction } from './useNavigationPrimaryAction';

export interface PausableNavigationAction extends NavigationGlassAction {
  /** Only the group is blocked for now, so the native button keeps its look. */
  readonly paused?: boolean;
}

/**
 * One descriptor is used for both UIKit measurement and the displayed action.
 * `groupDisabled` blocks every action at once, as each page transition does. An
 * available action is then only paused, so it does not flash as unavailable.
 */
export function pageActionDescriptor(
  action: NavigationRouteAction,
  groupDisabled: boolean,
): PausableNavigationAction {
  return {
    id: `page:${action.id}`,
    label: action.navigationLabel ?? action.label,
    accessibilityLabel: action.accessibilityLabel,
    // Only a hinted action carries the key, so unhinted payloads stay as they were.
    ...(action.accessibilityHint
      ? { accessibilityHint: action.accessibilityHint }
      : {}),
    testID: action.testID,
    disabled: groupDisabled || action.disabled,
    ...(groupDisabled && !action.disabled ? { paused: true } : {}),
    busy: action.busy,
    primary: !action.destructive && action.emphasis !== 'secondary',
    destructive: Boolean(action.destructive),
    railAnchor: action.railAnchor ?? 'default',
    systemImageName: action.systemImageName ?? 'ellipsis',
  };
}

/** More joins root tabs only on bottom layouts; it never acquires selection. */
export function navigationMoreDescriptor(root: boolean): NavigationGlassAction {
  return {
    id: root ? 'navigation-overflow' : 'page:overflow',
    label: navigationText.navigationOverflow.label,
    accessibilityLabel: navigationText.navigationOverflow.accessibilityLabel,
    testID: 'navigation-page-action-overflow',
    systemImageName: 'ellipsis',
    rootTab: root,
    primary: !root,
  };
}

/** The side and its measured no-fit pager always expose the same original action order. */
export function measuredRailActionDescriptors(
  navigation: readonly NavigationGlassAction[],
  pages: readonly NavigationRouteAction[],
  disabled: boolean,
) {
  return [
    ...navigation.filter(action => action.id === 'back'),
    ...[
      ...pages.filter(action => action.railAnchor === 'top'),
      ...pages.filter(action => action.railAnchor !== 'top'),
    ].map(action => ({
      ...pageActionDescriptor(action, disabled),
      systemImageName: action.systemImageName,
    })),
    ...navigation.filter(action => action.id !== 'back'),
  ];
}

/** Page measurements depend on rendered controls, not callback lifetime. */
export function pageActionMeasurementRevision(
  routeKey: string,
  width: number,
  fontScale: number,
  navigationActions: readonly NavigationGlassAction[],
  actions: readonly NavigationRouteAction[],
) {
  return JSON.stringify([
    routeKey,
    width,
    fontScale,
    navigationActions,
    actions.map(action => [
      action.id,
      action.label,
      action.navigationLabel,
      action.disabled,
      action.busy,
      action.systemImageName,
      action.destructive,
      action.emphasis,
      action.railAnchor,
    ]),
  ]);
}
