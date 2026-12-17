import { Platform } from 'react-native';
import {
  NavigationGlassSurface,
  type NavigationGlassAction,
  type NavigationGlassActionEventHandler,
} from './NavigationGlassSurface';
import type { NavigationSurface } from './NavigationActionBar';
import { isInertRail } from './useRetainedAttachedRail';

/** Keep the same descriptors and slot order during an inert observation, but
 * forbid both a direct navigation event and opening an overflow menu. */
export function navigationRailActionProps(
  actions: readonly NavigationGlassAction[],
  onAction: NavigationGlassActionEventHandler,
  onOverflow: () => void,
  testID: string,
  dispatchRailAuthority?: string,
) {
  const inert = isInertRail(dispatchRailAuthority);
  const forward: NavigationGlassActionEventHandler = event => {
    if (inert) return;
    if (event.nativeEvent.id === 'navigation-overflow') onOverflow();
    else onAction(event);
  };
  return {
    testID,
    dispatchRailAuthority,
    onAction: forward,
    actions: inert
      ? actions.map(action => ({ ...action, disabled: true }))
      : actions,
  };
}

export const isNative = (Surface: NavigationSurface) =>
  Surface === NavigationGlassSurface && Platform.OS === 'ios';

export function surfaceTestID(Surface: NavigationSurface) {
  return isNative(Surface)
    ? 'navigation-bar-native-surface'
    : 'navigation-bar-fallback';
}
