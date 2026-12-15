import { render, screen } from '@testing-library/react-native';
import { Animated, Text } from 'react-native';
import { createNavigationController } from '../navigationController';
import { NavigationRouteAdapter } from '../NavigationRouteAdapter';
import { NavigationMotionContext } from '../NavigationMotionContext';
import { createNavigationRootTabs } from '../rootTabs';

jest.mock('react-native-safe-area-context', () =>
  require('../../../test-support/safeAreaMock').fixedSafeAreaMock(34),
);

test('fades only on a real root-tab change', async () => {
  const controller = createNavigationController<'root'>('root');
  const content = (contentKey: 'records' | 'overview') => (
    <NavigationMotionContext.Provider value={false}>
      <NavigationRouteAdapter
        controller={controller}
        rootTabs={() => createNavigationRootTabs(contentKey, jest.fn())}
      >
        {() => <Text>{contentKey}</Text>}
      </NavigationRouteAdapter>
    </NavigationMotionContext.Provider>
  );
  const view = await render(content('records'));
  const timing = jest.spyOn(Animated, 'timing');
  try {
    const rootFade = () =>
      timing.mock.calls.filter(
        ([, config]) =>
          config.toValue === 0 &&
          config.duration === 200 &&
          config.isInteraction === false &&
          config.useNativeDriver,
      );
    await view.rerender(content('records'));
    expect(rootFade()).toHaveLength(0);
    expect(screen.getByText('records')).toBeVisible();

    await view.rerender(content('overview'));
    expect(rootFade()).toHaveLength(1);
    expect(screen.getByText('overview')).toBeVisible();
    expect(
      screen.queryByText('records', { includeHiddenElements: true }),
    ).toBeNull();
  } finally {
    timing.mockRestore();
  }
});

test('publishes Records as one root destination rather than a pair of tabs', () => {
  expect(createNavigationRootTabs('records', jest.fn())).toMatchObject({
    activeTab: 'records',
    contentKey: 'records',
  });
});
