import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { useLayoutEffect } from 'react';
import { Text } from 'react-native';
import {
  NavigationRouteAdapter,
  type NavigationRouteActions,
} from '../NavigationRouteAdapter';
import { createNavigationController } from '../navigationController';
import type { AppNavigationRoute } from '../../routes/appNavigationRoute';

jest.mock('../MeasuredNavigationSurface', () => {
  const { View } = require('react-native') as typeof import('react-native');
  const insets = { top: 0, left: 0, right: 0, bottom: 34 };
  return {
    useOptionalMeasuredInsets:
      require('../../../test-support/safeAreaMock').optionalFixtureInsets(
        insets,
      ),
    MeasuredWindowLayout:
      require('../../../test-support/safeAreaMock').fixtureWindowOwner(
        () => insets,
      ),
    useMeasuredSurfaceInsets: () => insets,
    MeasuredLocalLayout: View,
    MeasuredSurfaceContent: View,
  };
});

function SafeRoute({
  route,
  registerLeaveState,
}: NavigationRouteActions<AppNavigationRoute>) {
  useLayoutEffect(
    () =>
      registerLeaveState({
        readState: () => ({
          canLeave: true,
          hasUnsavedChanges: false,
          hasOngoingOperation: false,
          isRecording: false,
          revision: 0,
          inputRevision: 0,
        }),
      }),
    [registerLeaveState],
  );
  return <Text testID={route.name}>{route.name}</Text>;
}

test.each([
  ['saved-recordings', 'false'],
  ['manual-history', 'false'],
  ['generated-reports', 'false'],
] as const)(
  'keeps Back while configuring route-interior swipes for %s',
  async (route, fullScreen) => {
    const controller = createNavigationController<AppNavigationRoute>('root');
    controller.push(route);
    const view = await render(
      <NavigationRouteAdapter controller={controller}>
        {actions => <SafeRoute {...actions} />}
      </NavigationRouteAdapter>,
    );
    let node = await screen.findByTestId(route);
    while (node.parent && !('fullScreenSwipeEnabled' in node.props)) {
      node = node.parent;
    }
    expect(node.props).toHaveProperty('fullScreenSwipeEnabled', fullScreen);
    expect(node.props).toHaveProperty('gestureEnabled', true);
    await fireEvent.press(screen.getByTestId('navigation-back'));
    await waitFor(() =>
      expect(controller.getSnapshot().currentRoute.name).toBe('root'),
    );
    await view.unmount();
  },
);
