import { usePreventRemove } from '@react-navigation/core';
import type { OrotNativeRouteScreenProps } from './OrotNativeStackNavigator';
import { useCallback, useContext, useEffect, useRef } from 'react';
import type { NavigationRoute } from './navigationController';
import { observeNavigationTest } from './navigationTestObservation';
import { NativeRouteRegistryContext } from './nativeRouteRegistry';

/** Keeps UIKit-originated removals behind the app's current leave guard. */
export default function NativeRouteScreen({
  route,
  navigation,
}: OrotNativeRouteScreenProps) {
  const registry = useContext(NativeRouteRegistryContext);
  if (!registry) {
    throw new Error('The native route stack has no route registry.');
  }

  const routeKey = route.params.routeKey;
  const currentRoute = registry.routes.find(item => item.key === routeKey);
  const lastRoute = useRef<NavigationRoute<string> | null>(
    currentRoute ?? null,
  );
  if (currentRoute) lastRoute.current = currentRoute;

  const registryRef = useRef(registry);
  registryRef.current = registry;
  const requestGuardedBack = useCallback(() => {
    const latest = registryRef.current;
    if (
      latest.routes.some(item => item.key === routeKey) &&
      !latest.isTransitioning
    ) {
      latest.requestBack();
    }
  }, [routeKey]);

  // Safe routes let UIKit finish or cancel interactively. Dirty routes retain the shared guard.
  usePreventRemove(
    registry.routes.some(item => item.key === routeKey) &&
      !registry.canNativeGoBack(routeKey),
    requestGuardedBack,
  );

  useEffect(
    () =>
      navigation.addListener('beforeRemove', event => {
        observeNavigationTest('beforeRemove-listener', { routeKey });
        // Capture permission before the native pop unmounts its leave-state owner.
        const permitted = registryRef.current.prepareNativeBack(routeKey);
        // The live owner can reject a pop before the render-derived native guard updates.
        // Keep the Core descriptor intact and let the existing shared guard decide.
        if (!permitted && !event.defaultPrevented) {
          event.preventDefault();
          requestGuardedBack();
        }
      }),
    [navigation, requestGuardedBack, routeKey],
  );

  const retainedRoute = lastRoute.current;
  return retainedRoute ? registry.renderRoute(retainedRoute) : null;
}
