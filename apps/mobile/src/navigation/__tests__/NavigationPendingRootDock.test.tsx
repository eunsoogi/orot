import '../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { StyleSheet, View } from 'react-native';
import { NavigationRouteAdapter } from '../NavigationRouteAdapter';
import { NavigationGlassFallbackSurface } from '../NavigationGlassFallbackSurface';
import { createNavigationController } from '../navigationController';
import { useNavigationRouteActions } from '../useNavigationRouteActions';

const retry = jest.fn();
const actions = [
  {
    id: 'retry',
    label: 'Retry',
    accessibilityLabel: 'Retry',
    testID: 'root-pending-retry',
    systemImageName: 'arrow.clockwise',
    onPress: retry,
  },
] as const;

function PendingRoot() {
  useNavigationRouteActions(actions);
  return <View testID="root-pending-body" />;
}

test('a task-only route cannot insert an empty padded navigation surface beside its only measured direct aperture', async () => {
  const view = await render(
    <NavigationRouteAdapter
      controller={createNavigationController('root')}
      compactChrome
      surface={NavigationGlassFallbackSurface}
    >
      {() => <PendingRoot />}
    </NavigationRouteAdapter>,
  );
  try {
    const original = screen.getByTestId('root-pending-body');
    const viewport = { x: 0, y: 0, width: 59, height: 800 };
    await fireEvent(
      screen.getByTestId('navigation-window-geometry-sensor', {
        includeHiddenElements: true,
      }),
      'geometryChange',
      {
        nativeEvent: {
          windowBounds: { ...viewport, width: 390 },
          viewportBounds: viewport,
          safeAreaInsets: { top: 0, left: 0, right: 0, bottom: 0 },
          reservedRegionsSupported: true,
          reservedRegions: [],
          hasHinge: false,
          windowObservationID: 'd9c660be-76b3-45e0-89bd-a5baa7d4cf23',
        },
      },
    );
    await fireEvent(
      screen.getByTestId('navigation-visible-viewport'),
      'layout',
      {
        nativeEvent: { layout: viewport },
      },
    );
    const dock = screen.getByTestId('navigation-direct-pending-dock');
    expect(dock.parent).toHaveStyle({ width: 44 });
    const oldEmpty = screen.queryByTestId('navigation-bar-fallback');
    // The empty fallback surface itself requires two lg gutters and cannot
    // share the 44pt exact inner row with the sole 44pt actual task.
    if (oldEmpty) {
      const padding = StyleSheet.flatten(
        oldEmpty.props.style,
      ).paddingHorizontal;
      expect(typeof padding).toBe('number');
      expect(44 + 2 * Number(padding)).toBeLessThanOrEqual(44);
    }
    expect(oldEmpty).toBeNull();
    expect(screen.queryByTestId('navigation-back')).toBeNull();
    expect(screen.getByTestId('root-pending-body')).toBe(original);
    expect(screen.getAllByTestId('root-pending-retry')).toHaveLength(1);
    await fireEvent.press(within(dock).getByTestId('root-pending-retry'));
    expect(retry).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
  }
});
