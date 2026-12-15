import type { NavigationRouteActions } from '../navigation/navigationRouteContracts';
import type { AppNavigationRoute } from '../routes/appNavigationRoute';

/** The navigation the 식단 screens use; routes carry no params, see `dietSession.ts`. */
export type DietRouteActions = Pick<
  NavigationRouteActions<AppNavigationRoute>,
  'push' | 'replace' | 'onBack' | 'onHome' | 'ownership'
> &
  Partial<Pick<NavigationRouteActions<AppNavigationRoute>, 'route'>>;
