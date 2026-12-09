import { navigationText } from '../i18n/navigation';
import type { NavigationGlassAction } from './NavigationGlassSurface';
import type { NavigationRouteAction } from './useNavigationPrimaryAction';

/** One descriptor is used for both UIKit measurement and the displayed action. */
export function pageActionDescriptor(
  action: NavigationRouteAction,
  disabled: boolean,
): NavigationGlassAction {
  return {
    id: `page:${action.id}`,
    label: action.navigationLabel ?? action.label,
    accessibilityLabel: action.accessibilityLabel,
    // Only a hinted action carries the key, so unhinted payloads stay as they were.
    ...(action.accessibilityHint
      ? { accessibilityHint: action.accessibilityHint }
      : {}),
    testID: action.testID,
    disabled: disabled || action.disabled,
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
