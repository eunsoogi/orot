import { useMemo } from 'react';
import { AppRegistry, StyleSheet, View } from 'react-native';
import { providerSuccess } from '@orot/model-runtime';
import type { AiFeatureServiceDependencies } from '../src/aiFeatures/integration/featureServices';
import { AdaptiveColumns } from '../src/layout/AdaptiveColumns';
import { PageHeading } from '../src/layout/PageHeading';
import { appSpacing } from '../src/layout/appSpacing';
import { settingsPageStyles } from '../src/layout/settingsPagePresentation';
import { appContentLayoutOwner } from '../src/navigation/appContentLayoutPolicy';
import { useNavigationLeaveStateRegistration } from '../src/navigation';
import { NavigationRouteAdapter } from '../src/navigation/NavigationRouteAdapter';
import { NavigationRouteScrollView } from '../src/navigation/NavigationRouteScrollView';
import { createNavigationController } from '../src/navigation/navigationController';
import type { NavigationRouteActions } from '../src/navigation/NavigationRouteAdapter';
import type { AppNavigationRoute } from '../src/routes/appNavigationRoute';
import { SettingsChatGPTAccountRoute } from '../src/routes/SettingsChatGPTAccountRoute';
import { SettingsAccountsRoute } from '../src/routes/SettingsAccountsRoute';
import { SettingsRoute } from '../src/routes/SettingsRoute';
import { RegistryApiKeyAccountCard } from '../src/providers/apiKey/RegistryApiKeyAccountCard';
import { apiKeyProviderDescriptor } from '../src/providers/apiKey/apiKeyProviderRegistry';
import type { ApiKeyCredentialStore } from '../src/providers/apiKey/apiKeyCredentialStore';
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

const anthropicDescriptor = apiKeyProviderDescriptor('anthropic-api')!;

/** In-memory organization-scoped fixture for layout and accessibility checks. It never
 * reads or writes Keychain, and its placeholder key only reaches the synthetic transport. */
const syntheticAnthropicStore: ApiKeyCredentialStore = {
  descriptor: anthropicDescriptor,
  status: async () => ({ connected: true }),
  saveKey: async () => {
    throw new Error('The layout fixture does not save keys.');
  },
  removeKey: async () => {
    throw new Error('The layout fixture does not remove keys.');
  },
  consentCredential: async () => ({
    epoch: '0'.repeat(64),
    anthropicWorkspace: {
      organizationId: '12345678-1234-5678-1234-567812345678',
      workspaceId: 'wrkspc_layout_fixture',
    },
    isCurrent: () => true,
    subscribe: () => () => undefined,
  }),
  requestKey: async () => 'synthetic-layout-key',
  subscribe: () => () => undefined,
  credentialMutation: {
    capture: () => () => true,
    subscribe: () => () => undefined,
  },
};

const readFixtureApiStatus = async (id: string) => id === 'anthropic-api';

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

/** Production account page with a synthetic store. Like the production route it must
 * register its leave state; Back stays blocked on a route without one. */
function AnthropicAccountFixture({
  actions,
}: {
  readonly actions: NavigationRouteActions<AppNavigationRoute>;
}) {
  useNavigationLeaveStateRegistration({
    canLeave: true,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  });
  return (
    <NavigationRouteScrollView testID="settings-api-account-screen">
      <AdaptiveColumns
        testID="settings-api-account-screen-panels"
        primary={
          <View style={styles.page}>
            <PageHeading>{anthropicDescriptor.displayName}</PageHeading>
            <RegistryApiKeyAccountCard
              store={syntheticAnthropicStore}
              transport={async () => {
                throw new Error(
                  'The layout fixture does not send API requests.',
                );
              }}
              active={actions.ownership?.isRouteActive?.() ?? true}
              ownership={actions.ownership}
              hideHeading
            />
          </View>
        }
      />
    </NavigationRouteScrollView>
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
          if (
            name === 'settings-account-chatgpt' ||
            name === 'settings-account-anthropic-api'
          )
            actions.push(name);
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
  if (actions.route.name === 'settings-account-anthropic-api') {
    return <AnthropicAccountFixture actions={actions} />;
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

const styles = StyleSheet.create({
  page: {
    ...settingsPageStyles.inset,
    gap: appSpacing.xl,
    paddingBottom: appSpacing.xl,
  },
});

AppRegistry.registerComponent(appName, () => SettingsAccountsLayoutProbe);
