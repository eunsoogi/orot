import '../../../test-support/mocks/safeArea';
import '../testSupport/activeSettingsSyncProtection';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import {
  appContentLayoutOwner,
  appRouteIsScrollable,
} from '../../navigation/appContentLayoutPolicy';
import { createNavigationController } from '../../navigation/navigationController';
import { openGeometry } from '../../navigation/testSupport/navigationOpenGeometry';
import { apiKeyCredentialStore } from '../../providers/apiKey/apiKeyCredentialStore';
import { apiKeyProviders } from '../../providers/apiKey/apiKeyProviderRegistry';
import { nativeChatGPTSelectionServices } from '../../providers/selection/chatGPTServices';
import { openAIApiKeyAccountAdapter } from '../../voiceSettings/openAIApiKeyAccount';
import { AppRouteContent } from '../AppRouteContent';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { recordsRouteTestProps } from '../testSupport/recordsRouteTestProps';

afterEach(() => jest.restoreAllMocks());

test('the Settings entry opens one exact provider form and the same Duo rail goes back twice', async () => {
  for (const descriptor of apiKeyProviders) {
    jest
      .spyOn(apiKeyCredentialStore(descriptor), 'status')
      .mockResolvedValue({ connected: false });
  }
  jest
    .spyOn(openAIApiKeyAccountAdapter, 'status')
    .mockResolvedValue({ connected: false });
  const listAccounts = jest.fn(async () => []);
  const controller = createNavigationController<AppNavigationRoute>('root');
  const settings = recordsRouteTestProps();
  await render(
    <NavigationRouteAdapter
      controller={controller}
      contentLayoutOwner={appContentLayoutOwner}
      scrollable={route => appRouteIsScrollable(route, 'settings')}
    >
      {actions => (
        <AppRouteContent
          {...settings}
          activeTab="settings"
          actions={actions}
          openProviderSettings={() => controller.push('settings-provider')}
          serviceDependencies={{
            selectedAi: {
              chatGPTServices: {
                ...nativeChatGPTSelectionServices,
                listAccounts,
              },
            },
          }}
          onProviderSelectionCommitted={jest.fn()}
        />
      )}
    </NavigationRouteAdapter>,
  );
  await fireEvent(
    screen.getByTestId('navigation-window-geometry-sensor'),
    'geometryChange',
    {
      nativeEvent: openGeometry,
    },
  );
  await fireEvent.press(screen.getByTestId('settings-open-accounts'));
  await screen.findByRole('header', { name: '외부 제공자' });
  expect(controller.getSnapshot().currentRoute.name).toBe('settings-accounts');
  expect(
    await screen.findByRole('button', { name: 'Google Cloud API, 연결 안 됨' }),
  ).toBeVisible();
  expect(screen.queryByTestId('gemini-api-connect')).toBeNull();

  await fireEvent.press(
    screen.getByTestId('settings-external-provider-gemini-api'),
  );
  expect(
    await screen.findByRole('header', { name: 'Google Cloud API' }),
  ).toBeVisible();
  expect(controller.getSnapshot().currentRoute.name).toBe(
    'settings-account-gemini-api',
  );
  expect(await screen.findByTestId('gemini-api-connect')).toBeVisible();
  expect(screen.queryByTestId('anthropic-api-connect')).toBeNull();
  expect(screen.getAllByTestId('navigation-right-rail')).toHaveLength(1);
  expect(screen.getAllByTestId('navigation-back')).toHaveLength(1);
  await fireEvent.press(screen.getByTestId('navigation-back'));
  await waitFor(() =>
    expect(controller.getSnapshot().currentRoute.name).toBe(
      'settings-accounts',
    ),
  );
  expect(
    await screen.findByRole('header', { name: '외부 제공자' }),
  ).toBeVisible();
  await fireEvent.press(screen.getByTestId('navigation-back'));
  await waitFor(() =>
    expect(controller.getSnapshot().currentRoute.name).toBe('root'),
  );
  expect(screen.getByTestId('settings-open-accounts')).toBeVisible();
});
