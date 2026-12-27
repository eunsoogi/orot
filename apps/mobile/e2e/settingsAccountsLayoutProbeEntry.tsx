import { useMemo } from 'react';
import { AppRegistry } from 'react-native';
import { providerSuccess } from '@orot/model-runtime';
import type { AiFeatureServiceDependencies } from '../src/aiFeatures/integration/featureServices';
import { appContentLayoutOwner } from '../src/navigation/appContentLayoutPolicy';
import { NavigationRouteAdapter } from '../src/navigation/NavigationRouteAdapter';
import { createNavigationController } from '../src/navigation/navigationController';
import type { NavigationRouteActions } from '../src/navigation/NavigationRouteAdapter';
import type { AppNavigationRoute } from '../src/routes/appNavigationRoute';
import { SettingsChatGPTAccountRoute } from '../src/routes/SettingsChatGPTAccountRoute';
import { SettingsAccountsRoute } from '../src/routes/SettingsAccountsRoute';
import { SettingsRoute } from '../src/routes/SettingsRoute';
import { createAppleSelectionOption } from '../src/providers/selection/options';
import type { ChatGPTSelectionServices } from '../src/providers/selection/chatGPTServices';
import type { ProviderSelectionStore } from '../src/providers/selection/types';
import { name as appName } from '../app.json';

const fixtureAccount = {
  issuedClientID: 'synthetic-settings-account-layout',
  requiresSignIn: false,
  hasDirectPlanAccess: true,
};

const selectionStore: ProviderSelectionStore = {
  load: async () => null,
  save: async () => undefined,
  clear: async () => undefined,
};

// The account layout probe never reads credentials; auth actions fail closed if reached.
const chatGPTServices: ChatGPTSelectionServices = {
  listAccounts: async () => [fixtureAccount],
  listModels: async () =>
    providerSuccess([
      {
        id: 'synthetic-settings-account-model',
        slug: 'synthetic-settings-account-model',
        displayName: 'Synthetic account layout model',
      },
    ]),
  signIn: async () => {
    throw new Error('The layout fixture does not support sign-in.');
  },
  signOut: async () => {
    throw new Error('The layout fixture does not support sign-out.');
  },
  cancelSignIn: () => undefined,
};

const serviceDependencies: AiFeatureServiceDependencies = {
  selectedAi: {
    selectionStore,
    chatGPTServices,
    loadAppleOption: async () => createAppleSelectionOption('available', 4096),
  },
};

const readFixtureApiStatus = async () => false;

// Keep this fixture on the production adapter while selecting only Settings accounts.
function SettingsAccountsLayoutProbe() {
  const controller = useMemo(
    () => createNavigationController<AppNavigationRoute>('root'),
    [],
  );

  return (
    <NavigationRouteAdapter
      contentLayoutOwner={appContentLayoutOwner}
      controller={controller}
      rootTabs={route =>
        route.name === 'root'
          ? { activeTab: 'settings', onSelect: () => undefined }
          : undefined
      }
      scrollable={route => route.name === 'root'}
    >
      {actions => renderRoute(actions)}
    </NavigationRouteAdapter>
  );
}

function renderRoute(actions: NavigationRouteActions<AppNavigationRoute>) {
  if (actions.route.name === 'settings-accounts') {
    return (
      <SettingsAccountsRoute
        active={actions.ownership?.isRouteActive?.() ?? true}
        chatGPTServices={chatGPTServices}
        readApiStatus={readFixtureApiStatus}
        onOpen={name => {
          if (name === 'settings-account-chatgpt') actions.push(name);
        }}
      />
    );
  }
  if (actions.route.name === 'settings-account-chatgpt') {
    return (
      <SettingsChatGPTAccountRoute
        actions={actions}
        onSelectionCommitted={() => undefined}
        serviceDependencies={serviceDependencies}
      />
    );
  }
  if (actions.route.name !== 'root') return null;

  return (
    <SettingsRoute
      selectedProvider="Synthetic current provider"
      selectedAiResolverOptions={serviceDependencies.selectedAi}
      onOpenProviderSettings={() => undefined}
      onOpenAccounts={() => actions.push('settings-accounts')}
      onOpenDisplayMode={() => {}}
      onOpenNotifications={() => undefined}
      onOpenMemory={() => undefined}
      onOpenPrivacy={() => undefined}
      onOpenPrivacyPolicy={() => undefined}
    />
  );
}

AppRegistry.registerComponent(appName, () => SettingsAccountsLayoutProbe);
