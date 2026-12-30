import { useCallback, useMemo, useState } from 'react';
import { AppRegistry, NativeModules, Text } from 'react-native';
import ProviderSelectionScreen from '../src/providers/selection/ProviderSelectionScreen';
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
    loadAppleOption: async () => createAppleSelectionOption('available', 4096),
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
function SettingsProviderLayoutProbe({
  reactRail,
  legacyVoiceCatalog = false,
}: {
  reactRail: boolean;
  legacyVoiceCatalog?: boolean;
}) {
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
      {actions =>
        renderRoute(
          actions,
          selectedProvider,
          onSelectionCommitted,
          legacyVoiceCatalog,
        )
      }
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
  legacyVoiceCatalog: boolean,
) {
  if (actions.route.name === 'settings-provider') {
    // Test the retained legacy safeguards with the same in-memory fixture.
    // Never use the account-selection flow or its credential fallback here.
    if (legacyVoiceCatalog)
      return (
        <ProviderSelectionScreen
          presentation="settings-provider"
          options={[]}
          requirements={{ inputTypes: ['text'] }}
          selectionStore={selectionStore}
        />
      );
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
      onOpenPrivacyConsent={() => undefined}
    />
  );
}

function SettingsVoiceCatalogProbe() {
  const services = useModelSettingsServices();
  // Only the explicitly selected synthetic voice scenario reads this flag.
  const settings = NativeModules.SettingsManager;
  const launch = settings?.settings ?? settings?.getConstants?.().settings;
  const legacy = launch?.OROT_TEST_LEGACY_VOICE_CATALOG === 'synthetic';
  const [refreshes, setRefreshes] = useState(0);
  const voice = useMemo<ModelSettingsServices['voice']>(
    () => ({
      ...cachedVoice,
      discoverModels: async signal => {
        setRefreshes(count => count + 1);
        return cachedVoice.discoverModels(signal);
      },
    }),
    [],
  );
  return (
    <ModelSettingsServicesContext.Provider value={{ ...services, voice }}>
      {legacy ? null : (
        <Text testID="synthetic-voice-catalog-refresh-count">{refreshes}</Text>
      )}
      <SettingsProviderLayoutProbe
        reactRail={false}
        legacyVoiceCatalog={legacy}
      />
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
