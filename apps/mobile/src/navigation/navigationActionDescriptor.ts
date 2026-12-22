import { navigationText } from '../i18n/navigation';
import type { NavigationGlassAction } from './NavigationGlassSurface';
import type { NavigationRouteAction } from './useNavigationPrimaryAction';

export interface NavigationPageGlassAction extends NavigationGlassAction {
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
): NavigationPageGlassAction {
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
