import { fireEvent, render, screen } from '@testing-library/react-native';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { openGeometry } from '../../navigation/__fixtures__/navigationOpenGeometry';
import {
  appContentLayoutOwner,
  appRouteIsScrollable,
} from '../../navigation/appContentLayoutPolicy';
import { createNavigationController } from '../../navigation/navigationController';
import { AppRouteContent } from '../AppRouteContent';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { recordsRouteTestProps } from '../testSupport/recordsRouteTestProps';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../healthkit/autoSyncLocal', () => ({
  configureLocalHealthKitAutoSync: jest.fn(),
  loadLocalHealthKitAutoSyncSelection: jest.fn(async () => ['sleep']),
  loadLocalHealthKitAutoSyncStatus: jest.fn(async () => null),
}));

test('the stock Health Data Back sends native viewport recovery before its first overlay layout', async () => {
  const controller = createNavigationController<AppNavigationRoute>('root');
  const props = recordsRouteTestProps();
  await render(
    <NavigationRouteAdapter
      controller={controller}
      contentLayoutOwner={appContentLayoutOwner}
      scrollable={route => appRouteIsScrollable(route, 'settings')}
      rootTabs={route =>
        route.name === 'root'
          ? { activeTab: 'settings', onSelect: () => {} }
          : undefined
      }
    >
      {actions => (
        <AppRouteContent {...props} activeTab="settings" actions={actions} />
      )}
    </NavigationRouteAdapter>,
  );
  const contracted = {
    ...openGeometry,
    safeAreaInsets: { ...openGeometry.safeAreaInsets, right: 86 },
    viewportBounds: { ...openGeometry.windowBounds, width: 920 },
  };
  const sensor = screen.getByTestId('navigation-window-geometry-sensor');
  await fireEvent(sensor, 'geometryChange', { nativeEvent: contracted });
  await fireEvent.press(
    screen.getByTestId('settings-open-permissions-and-sync'),
  );
  expect(
    await screen.findByTestId('settings-permissions-and-sync-title'),
  ).toBeVisible();
  expect(controller.getSnapshot().currentRoute.name).toBe('settings-privacy');

  const rail = screen.getByTestId('navigation-right-rail');
  const placement = () => ({
    top: rail.props.railBackTopInset,
    right: rail.props.railRightInset,
    height: rail.props.railAvailableHeight,
    layoutMode: rail.props.layoutMode,
  });
  const originalPlacement = placement();
  expect(originalPlacement).toMatchObject({ top: 128, layoutMode: 'right' });
  expect(screen.getAllByTestId('navigation-back')).toHaveLength(1);
  expect(screen.getByTestId('navigation-back')).toBeEnabled();
  const previousRevision = rail.props.geometryLayoutRevision;

  // The full window recovers before RN delivers the new route's overlay layout.
  const expanded = { ...contracted, viewportBounds: openGeometry.windowBounds };
  await fireEvent(sensor, 'geometryChange', { nativeEvent: expanded });
  expect(screen.getByTestId('navigation-right-rail')).toBe(rail);
  expect(placement()).toEqual(originalPlacement);
  const recovered = rail.props.geometryLayoutRevision;
  expect(recovered).not.toBe(previousRevision);
  expect(JSON.parse(recovered)).toEqual([
    null,
    [0, 0, 951, 669],
    [0, 0, 951, 669],
  ]);

  await fireEvent(sensor, 'geometryChange', {
    nativeEvent: {
      ...expanded,
      navigationSide: 'right',
      navigationFrame: { x: 891, y: 128, width: 48, height: 48 },
    },
  });
  // A native Back publication cannot schedule itself again.
  expect(rail.props.geometryLayoutRevision).toBe(recovered);
});
