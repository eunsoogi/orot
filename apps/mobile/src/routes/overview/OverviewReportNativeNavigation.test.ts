import { conversationTabAuthority } from '../AppRetainedConversationTab';
import { isFeatureScreenRoute } from '../../aiFeatures/integration/aiFeatureNavigation';
import { createNavigationController } from '../../navigation/navigationController';
import {
  appContentLayoutOwner,
  appRouteIsScrollable,
} from '../../navigation/appContentLayoutPolicy';
import { createNativeNavigationBindings } from '../../navigation/nativeNavigationActions';
import {
  allowsAppNavigationRoute,
  type AppNavigationRoute,
} from '../appNavigationRoute';

test.each([
  'overview-daily-summary',
  'overview-health-summary',
  'overview-disease-possibilities',
] as const)(
  '%s uses the shared route chrome and restores the same root',
  async name => {
    const controller = createNavigationController<AppNavigationRoute>(
      'root',
      allowsAppNavigationRoute,
    );
    const root = controller.getSnapshot().currentRoute;
    const detail = controller.pushOwned(root.key, name);
    if (!detail) throw new Error('Expected native-owned analysis destination');
    expect(isFeatureScreenRoute(name)).toBe(true);
    expect(controller.getSnapshot().routes).toEqual([root, detail.route]);
    const layoutOwner =
      typeof appContentLayoutOwner === 'function'
        ? appContentLayoutOwner(detail.route)
        : appContentLayoutOwner;
    expect(layoutOwner).toBe('screen');
    // Canonical Overview workspace owns the one inner reader and composer dock.
    expect(appRouteIsScrollable(detail.route, 'overview')).toBe(false);
    expect(controller.pushOwned(root.key, name)).toBeNull();
    const chrome = createNativeNavigationBindings({
      controller,
      snapshot: controller.getSnapshot(),
      backDisabled: false,
    });
    expect(chrome.actions).toEqual([
      expect.objectContaining({
        testID: 'navigation-back',
        accessibilityLabel: expect.any(String),
      }),
    ]);
    // NavigationRouteScene registers the normal leave policy for every mounted route.
    const unregister = controller.registerLeaveGuard(
      detail.route.key,
      () => true,
    );
    expect(await controller.requestBack()).toBe(true);
    expect(controller.getSnapshot().currentRoute).toBe(root);
    unregister();
  },
);

test('retains only the selected root behind its own analysis and direct citation', () => {
  const controller = createNavigationController<AppNavigationRoute>(
    'root',
    allowsAppNavigationRoute,
  );
  const root = controller.getSnapshot().currentRoute;
  let overviewSelected = true;
  const authority = conversationTabAuthority(
    controller,
    root,
    () => overviewSelected,
  );
  expect(authority.isOwnOverviewAnalysisCover()).toBe(false);
  const detail = controller.push('overview-health-summary');
  if (!detail) throw new Error('Expected the analysis to be pushed');
  expect(authority.isOwnOverviewAnalysisCover()).toBe(true);
  expect(authority.isEntryCurrent()).toBe(false);
  overviewSelected = false;
  expect(authority.isOwnOverviewAnalysisCover()).toBe(false);
  overviewSelected = true;
  expect(controller.push('source-detail')).not.toBeNull();
  expect(authority.isOwnOverviewAnalysisCover()).toBe(true);
  expect(controller.push('settings-provider')).not.toBeNull();
  expect(authority.isOwnOverviewAnalysisCover()).toBe(false);
});
