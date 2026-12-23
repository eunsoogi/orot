import ProviderSelectionScreen from '../../providers/selection/ProviderSelectionScreen';
import { render, screen } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { appContentLayoutOwner } from '../../navigation/appContentLayoutPolicy';
import { createNavigationController } from '../../navigation/navigationController';
import type { AppNavigationRoute } from '../appNavigationRoute';

jest.mock('react-native-safe-area-context', () =>
  require('../../../test-support/safeAreaMock').fixedSafeAreaMock(0),
);

test.each([
  ['settings-accounts', false],
  ['settings-health-data', false],
  ['settings-sync-status', false],
] as const)(
  '%s uses the expected measured-content owner',
  async (routeName, sceneOwnsColumns) => {
    const controller =
      createNavigationController<AppNavigationRoute>(routeName);
    const routeKey = controller.getSnapshot().currentRoute.key;

    await render(
      <NavigationRouteAdapter
        contentLayoutOwner={appContentLayoutOwner}
        controller={controller}
      >
        {({ route }) => (
          <Text testID="settings-route-content">{route.name}</Text>
        )}
      </NavigationRouteAdapter>,
    );

    expect(screen.getByTestId('settings-route-content').props.children).toBe(
      routeName,
    );
    // Account, backup, health-data, and sync-status screens measure their own panels.
    const sceneColumns = screen.queryByTestId(
      `navigation-route-columns-${routeKey}`,
    );
    expect(Boolean(sceneColumns)).toBe(sceneOwnsColumns);
  },
);

test.each(['settings-provider', 'settings-accounts'] as const)(
  '%s puts its shared large title inside the measured Settings lane',
  async presentation => {
    await render(
      <ProviderSelectionScreen
        presentation={presentation}
        screenTitle="Synthetic settings page"
        options={[]}
        requirements={{ inputTypes: ['text'] }}
        selectionStore={{
          load: async () => null,
          save: async () => undefined,
          clear: async () => undefined,
        }}
      />,
    );
    const lane = screen.getByTestId('settings-provider-columns-primary');
    expect(lane).toContainElement(screen.getByText('Synthetic settings page'));
    expect(screen.getByText('Synthetic settings page')).toHaveStyle({
      fontSize: 34,
      fontWeight: '700',
    });
    expect(screen.getAllByText('Synthetic settings page')).toHaveLength(1);
    expect(
      StyleSheet.flatten(
        screen.getByTestId(presentation + '-screen').props
          .contentContainerStyle,
      ),
    ).toMatchObject({ paddingLeft: 20, paddingRight: 20, paddingTop: 24 });
  },
);
