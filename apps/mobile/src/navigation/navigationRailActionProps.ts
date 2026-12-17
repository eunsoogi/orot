import { Platform } from 'react-native';
import {
  NavigationGlassSurface,
  type NavigationGlassAction,
  type NavigationGlassActionEventHandler,
} from './NavigationGlassSurface';
import type { NavigationSurface } from './NavigationActionBar';

/** Keep the standard surface event wiring and route its overflow locally. */
export function navigationRailActionProps(
  actions: readonly NavigationGlassAction[],
  onAction: NavigationGlassActionEventHandler,
  onOverflow: () => void,
  testID: string,
) {
  const forward: NavigationGlassActionEventHandler = event => {
    if (event.nativeEvent.id === 'navigation-overflow') onOverflow();
    else onAction(event);
  };
  return {
    testID,
    onAction: forward,
    actions,
  };
}

export const isNative = (Surface: NavigationSurface) =>
  Surface === NavigationGlassSurface && Platform.OS === 'ios';

export function surfaceTestID(Surface: NavigationSurface) {
  return isNative(Surface)
    ? 'navigation-bar-native-surface'
    : 'navigation-bar-fallback';
}
