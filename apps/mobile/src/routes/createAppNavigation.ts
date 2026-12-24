import { reportsLocalDataClear } from '../localDataClear/localDataClearSession';
import { createNavigationController } from '../navigation';
import {
  allowsAppNavigationRoute,
  type AppNavigationRoute,
} from './appNavigationRoute';

/** The app opens on its root. After all data was deleted it is mounted anew
 * and stays on the screen that reports the result. */
export function createAppNavigation() {
  const controller = createNavigationController<AppNavigationRoute>(
    'root',
    allowsAppNavigationRoute,
  );
  if (reportsLocalDataClear()) controller.push('settings-delete-data');
  return controller;
}
