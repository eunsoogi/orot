import { createEntryArbiter } from '../../appEntry/entryArbiter';
import { decodeRootURL } from '../../appEntry/rootDestination';
import { createRootURLDelivery } from '../../appEntry/rootURLDelivery';
import { ko } from '../../i18n/ko';
import { createNavigationController } from '../../navigation/navigationController';
import {
  allowsAppNavigationRoute,
  type AppNavigationRoute,
} from '../appNavigationRoute';

// The date-based health records list was removed. Saved health records stay
// in storage; only the screen and every way into it are gone.
const retired = 'health-timeline' as AppNavigationRoute;

function appNavigation() {
  return createNavigationController<AppNavigationRoute>(
    'root',
    allowsAppNavigationRoute,
  );
}

test('a stale caller cannot push, replace or adopt the retired health timeline', () => {
  const navigation = appNavigation();
  const original = navigation.getSnapshot();
  expect(navigation.push(retired)).toBeNull();
  expect(navigation.replace(retired)).toBeNull();
  expect(navigation.pushOwned(original.currentRoute.key, retired)).toBeNull();
  // The user stays on the valid Records root instead of an empty scene.
  expect(navigation.getSnapshot()).toBe(original);
  expect(navigation.getSnapshot().currentRoute.name).toBe('root');
  // The imported health library that remains is still reachable.
  expect(navigation.push('health-records')?.name).toBe('health-records');
});

test('a retired route left above a valid detail cannot replace that detail', () => {
  const navigation = appNavigation();
  const detail = navigation.push('health-records');
  expect(detail?.name).toBe('health-records');
  const before = navigation.getSnapshot();
  expect(navigation.replace(retired)).toBeNull();
  expect(navigation.push(retired)).toBeNull();
  expect(navigation.getSnapshot()).toBe(before);
  expect(navigation.getSnapshot().currentRoute.name).toBe('health-records');
});

test('an external link naming the retired screen opens nothing', () => {
  for (const raw of [
    'orot://open/v1/health-timeline',
    'orot://open/v1/records/health-timeline',
  ])
    expect(decodeRootURL(raw)).toBeNull();
  // The Records parent stays a valid public destination.
  expect(decodeRootURL('orot://open/v1/records')).toBe('records');
});

test('a queued native link to the retired screen is acknowledged without navigation', async () => {
  const controller = appNavigation();
  const original = controller.getSnapshot();
  const selectTab = jest.fn();
  const acknowledge = jest.fn(async () => undefined);
  const deliver = createRootURLDelivery({
    arbiter: createEntryArbiter(),
    controller,
    peek: async () => ({ id: 'stale', destination: 'health-timeline' }),
    acknowledge,
    canEnter: () => true,
    selectTab,
  });
  expect(await deliver()).toBe('deferred');
  expect(acknowledge).toHaveBeenCalledWith('stale');
  expect(selectTab).not.toHaveBeenCalled();
  expect(controller.getSnapshot()).toBe(original);
});

test('no translation for the retired screen remains', () => {
  expect(
    Object.keys(ko).filter(key => key.startsWith('healthTimeline.')),
  ).toEqual([]);
  expect(Object.values(ko)).not.toContain('날짜별 건강 기록');
});
