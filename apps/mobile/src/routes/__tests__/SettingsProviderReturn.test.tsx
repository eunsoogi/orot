import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { chatGPTCredentialMutation } from '../../providers/chatGPTConsentIdentity';
import { loadApiKeySelectionOptions } from '../../providers/apiKey/apiKeySelectionOptions';
import type { ChatGPTSelectionServices } from '../../providers/selection/chatGPTServices';
import { createAppleSelectionOption } from '../../providers/selection/options';
import { loadPrivateCloudComputeOption } from '../../providers/selection/privateCloudCompute';
import type { NavigationRouteActions } from '../../navigation/NavigationRouteAdapter';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { SettingsProviderRoute } from '../SettingsProviderRoute';

let mockFocused = true;
jest.mock('@react-navigation/native', () => ({
  useIsFocused: () => mockFocused,
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: () => undefined,
}));
jest.mock('../../providers/selection/privateCloudCompute', () => ({
  loadPrivateCloudComputeOption: jest.fn(),
}));
jest.mock('../../providers/apiKey/apiKeySelectionOptions', () => ({
  ...jest.requireActual('../../providers/apiKey/apiKeySelectionOptions'),
  loadApiKeySelectionOptions: jest.fn(),
}));

afterEach(() => {
  mockFocused = true;
  jest.restoreAllMocks();
});

test('retains settled model options with zero rereads on unchanged focus and app returns, while refreshing on credential mutation', async () => {
  const appListeners = new Set<(state: AppStateStatus) => void>();
  jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_type, listener) => {
      appListeners.add(listener);
      return {
        remove: () => {
          appListeners.delete(listener);
        },
      };
    });

  const apple = createAppleSelectionOption('available');
  const loadAppleOption = jest.fn(async () => apple);
  jest.mocked(loadPrivateCloudComputeOption).mockResolvedValue({
    ...apple,
    modelId: 'apple-private-cloud-compute-default',
    privacyBoundary: 'selected-context-remote',
  });
  jest.mocked(loadApiKeySelectionOptions).mockResolvedValue({
    options: [],
    states: {},
  });

  const firstAccount = {
    issuedClientID: 'synthetic-account-1',
    requiresSignIn: false,
    hasDirectPlanAccess: true,
  };
  const listAccounts = jest.fn(async () => [firstAccount]);
  const chatGPTServices: ChatGPTSelectionServices = {
    listAccounts,
    listModels: jest.fn(),
    signIn: jest.fn(),
    signOut: jest.fn(),
    cancelSignIn: jest.fn(),
  };
  const selectionStore = {
    load: jest.fn(async () => null),
    save: jest.fn(),
    clear: jest.fn(),
  };
  const actions = {
    route: { key: 'settings-provider-return', name: 'settings-provider' },
    onBack: jest.fn(async () => true),
    push: jest.fn(),
  } as unknown as NavigationRouteActions<AppNavigationRoute>;

  const element = () => (
    <SettingsProviderRoute
      actions={actions}
      onSelectionCommitted={jest.fn()}
      serviceDependencies={
        {
          selectedAi: {
            selectionStore,
            chatGPTServices,
            loadAppleOption,
          },
        } as never
      }
    />
  );

  const view = await render(element());
  const loadButton = await screen.findByTestId('settings-provider-load-models');
  await waitFor(() => expect(loadButton).toBeEnabled());
  expect(listAccounts).toHaveBeenCalledTimes(1);
  expect(loadAppleOption).toHaveBeenCalledTimes(1);
  expect(loadPrivateCloudComputeOption).toHaveBeenCalledTimes(1);
  expect(loadApiKeySelectionOptions).toHaveBeenCalledTimes(1);

  // Ordinary child-route return without any account or API-key mutation.
  mockFocused = false;
  await view.rerender(element());
  mockFocused = true;
  await view.rerender(element());

  // Ordinary AppState round trip without any mutation.
  await act(async () => {
    AppState.currentState = 'inactive';
    appListeners.forEach(listener => listener('inactive'));
    AppState.currentState = 'background';
    appListeners.forEach(listener => listener('background'));
    AppState.currentState = 'active';
    appListeners.forEach(listener => listener('active'));
  });

  expect(listAccounts).toHaveBeenCalledTimes(1);
  expect(loadAppleOption).toHaveBeenCalledTimes(1);
  expect(loadPrivateCloudComputeOption).toHaveBeenCalledTimes(1);
  expect(loadApiKeySelectionOptions).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('settings-provider-load-models')).toBeEnabled();

  // Authoritative credential mutation invalidates and refreshes accounts once settled.
  mockFocused = false;
  await view.rerender(element());
  let finishMutation!: () => void;
  await act(async () => {
    finishMutation = chatGPTCredentialMutation.begin();
  });
  await act(async () => {
    finishMutation();
  });
  mockFocused = true;
  await view.rerender(element());

  await waitFor(() => expect(listAccounts).toHaveBeenCalledTimes(2));
});
