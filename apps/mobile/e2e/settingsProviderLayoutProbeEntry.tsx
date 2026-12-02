import { useCallback, useMemo, useState } from 'react';
import { AppRegistry } from 'react-native';
import { providerSuccess } from '@orot/model-runtime';
import type { AiFeatureServiceDependencies } from '../src/aiFeatures/integration/featureServices';
import { SettingsRoute } from '../src/routes/SettingsRoute';
import { SettingsProviderRoute } from '../src/routes/SettingsProviderRoute';
import type { AppNavigationRoute } from '../src/routes/appNavigationRoute';
import { appContentLayoutOwner } from '../src/navigation/appContentLayoutPolicy';
import {
  NavigationGlassSurface,
  type NavigationGlassSurfaceProps,
} from '../src/navigation/NavigationGlassSurface';
import { NavigationGlassFallbackSurface } from '../src/navigation/NavigationGlassFallbackSurface';
import { NavigationRouteAdapter } from '../src/navigation/NavigationRouteAdapter';
import { createNavigationController } from '../src/navigation/navigationController';
import type { NavigationRouteActions } from '../src/navigation/NavigationRouteAdapter';
import type {
  ProviderSelection,
  ProviderSelectionStore,
} from '../src/providers/selection/types';
import type { ChatGPTSelectionServices } from '../src/providers/selection/chatGPTServices';
import { createAppleSelectionOption } from '../src/providers/selection/options';
import { name as appName } from '../app.json';
import {
  ModelSettingsServicesContext,
  useModelSettingsServices,
  type ModelSettingsServices,
} from '../src/agent/execution/ModelSettingsServices';

const cachedVoice: ModelSettingsServices['voice'] = {
  load: async () => ({
    mode: 'local',
    model: 'apple-system-speech',
    hasApiKey: true,
  }),
  accountStatus: async () => ({ connected: true, revision: 1 }),
  accountRevisionMatches: revision => revision === 1,
  loadDisplayModelCatalog: async revision =>
    revision === 1 ? ['gpt-live-1.1', 'gpt-6-sol'] : [],
  subscribe: () => () => undefined,
  discoverModels: async () => {
    // Exercise the real Refresh error UI without credentials or a provider call.
    throw new Error('network');
  },
  save: async () => {
    throw new Error('The catalog fixture does not support saving.');
  },
};

const fixtureAccount = {
  issuedClientID: 'synthetic-settings-layout-account',
  requiresSignIn: false,
  hasDirectPlanAccess: true,
};
let storedSelection: ProviderSelection | null = null;

const selectionStore: ProviderSelectionStore = {
  load: async () => storedSelection,
  save: async selection => {
    storedSelection = selection;
  },
  clear: async () => {
    storedSelection = null;
  },
};

// The native scenario uses synthetic catalog state; authentication actions fail closed without touching Keychain.
const chatGPTServices: ChatGPTSelectionServices = {
  listAccounts: async () => [fixtureAccount],
  listModels: async () =>
    providerSuccess([
      {
        id: 'synthetic-settings-model',
        slug: 'synthetic-settings-model',
        displayName: 'Synthetic settings model',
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
    loadAppleOption: async () => createAppleSelectionOption('available'),
  },
};

/** Switch only the contextual right rail and its dock in this opt-in fixture. */
function ProviderReactRail(props: NavigationGlassSurfaceProps) {
  if (
    props.layoutMode !== 'right' ||
    props.actions?.some(action => action.rootTab)
  ) {
    return <NavigationGlassSurface {...props} />;
  }

  return (
    <NavigationGlassFallbackSurface
      {...props}
      testID={`react-${props.testID}`}
    />
  );
}

// Host the real Settings provider route under the production adapter and geometry policy.
function SettingsProviderLayoutProbe({ reactRail }: { reactRail: boolean }) {
  const controller = useMemo(
    () => createNavigationController<AppNavigationRoute>('root'),
    [],
  );
  const [selectedProvider, setSelectedProvider] = useState(
    'Synthetic current provider',
  );
  const onSelectionCommitted = useCallback(
    (
      _selection: ProviderSelection,
      provider: { readonly displayName: string },
    ) => {
      setSelectedProvider(provider.displayName);
    },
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
      surface={reactRail ? ProviderReactRail : undefined}
    >
      {actions => renderRoute(actions, selectedProvider, onSelectionCommitted)}
    </NavigationRouteAdapter>
  );
}

function renderRoute(
  actions: NavigationRouteActions<AppNavigationRoute>,
  selectedProvider: string,
  onSelectionCommitted: (
    selection: ProviderSelection,
    provider: { readonly displayName: string },
  ) => void,
) {
  if (actions.route.name === 'settings-provider') {
    return (
      <SettingsProviderRoute
        actions={actions}
        onSelectionCommitted={onSelectionCommitted}
        serviceDependencies={serviceDependencies}
      />
    );
  }
  if (actions.route.name !== 'root') return null;

  return (
    <SettingsRoute
      selectedProvider={selectedProvider}
      selectedAiResolverOptions={serviceDependencies.selectedAi}
      onOpenProviderSettings={() => actions.push('settings-provider')}
      onOpenAccounts={() => undefined}
      onOpenDisplayMode={() => {}}
      onOpenNotifications={() => undefined}
      onOpenMemory={() => undefined}
      onOpenPrivacy={() => undefined}
      onOpenPrivacyPolicy={() => undefined}
      onOpenHealthData={() => undefined}
      onOpenSyncStatus={() => undefined}
    />
  );
}

function SettingsVoiceCatalogProbe() {
  const services = useModelSettingsServices();
  return (
    <ModelSettingsServicesContext.Provider
      value={{ ...services, voice: cachedVoice }}
    >
      <SettingsProviderLayoutProbe reactRail={false} />
    </ModelSettingsServicesContext.Provider>
  );
}

/** Keep the synthetic Voice catalog independent from the contextual React rail. */
export function registerSettingsProviderLayoutProbe(
  mode: 'standard' | 'react-rail' | 'voice-catalog',
) {
  AppRegistry.registerComponent(appName, () =>
    mode === 'voice-catalog'
      ? SettingsVoiceCatalogProbe
      : () => <SettingsProviderLayoutProbe reactRail={mode === 'react-rail'} />,
  );
}
