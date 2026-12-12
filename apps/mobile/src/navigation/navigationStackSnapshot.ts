import type {
  NavigationRoute,
  NavigationSnapshot,
} from './navigationControllerTypes';

export function createRoute<Name extends string>(name: Name, sequence: number) {
  return { key: 'route-' + sequence, name };
}

export function createSnapshot<Name extends string>(
  routes: readonly NavigationRoute<Name>[],
  isTransitioning: boolean,
): NavigationSnapshot<Name> {
  const currentRoute = routes[routes.length - 1];
  if (!currentRoute) throw new Error('Navigation requires a root route.');

  return {
    routes,
    currentRoute,
    canGoBack: routes.length > 1,
    isTransitioning,
  };
}
