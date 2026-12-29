import { useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
import { AppText } from '../layout/AppText';
import { PageHeading } from '../layout/PageHeading';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { settingsPageStyles } from '../layout/settingsPagePresentation';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { useNavigationLeaveStateRegistration } from '../navigation';
import { NavigationRouteScrollView } from '../navigation/NavigationRouteScrollView';
import { readExternalChatGPTConnection } from '../providers/selection/externalAccountConnection';
import { apiKeyProviders } from '../providers/apiKey/apiKeyProviderRegistry';
import { apiKeyCredentialStore } from '../providers/apiKey/apiKeyCredentialStore';
import { OpenAIApiKeyAccountCard } from '../voiceSettings/OpenAIApiKeyAccountCard';
import { RegistryApiKeyAccountCard } from '../providers/apiKey/RegistryApiKeyAccountCard';
import { openAIApiKeyAccountAdapter } from '../voiceSettings/openAIApiKeyAccount';
import type { ApiKeyProviderId } from '../providers/apiKey/apiKeyProviderTypes';
import type { AiFeatureServiceDependencies } from '../aiFeatures/integration/featureServices';
import { SettingsRouteRow } from './SettingsRouteRows';
import { settingsListSurface } from './settingsListColors';

type ProviderId = 'chatgpt' | 'openai-api' | ApiKeyProviderId;
export type SettingsAccountDetailRoute = `settings-account-${ProviderId}`;
type ConnectionState =
  'checking' | 'connected' | 'disconnected' | 'unavailable';
type ChatGPTServices = NonNullable<
  NonNullable<AiFeatureServiceDependencies['selectedAi']>['chatGPTServices']
>;

const providers = [
  { id: 'chatgpt', name: 'ChatGPT' },
  { id: 'openai-api', name: 'OpenAI API' },
  ...apiKeyProviders.map(descriptor => ({
    id: descriptor.id,
    name: descriptor.displayName,
  })),
] as const;

async function readLocalApiStatus(
  id: Exclude<ProviderId, 'chatgpt'>,
): Promise<boolean> {
  if (id === 'openai-api')
    return (await openAIApiKeyAccountAdapter.status()).connected;
  const descriptor = apiKeyProviders.find(candidate => candidate.id === id);
  if (!descriptor) throw new Error('Unknown external provider');
  return (await apiKeyCredentialStore(descriptor).status()).connected;
}

function useAccountPageNavigation() {
  useNavigationLeaveStateRegistration({
    canLeave: true,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  });
}

function AccountPage({
  children,
  title,
  testID,
}: {
  readonly children: ReactNode;
  readonly title: string;
  readonly testID: string;
}) {
  return (
    <NavigationRouteScrollView testID={testID}>
      <AdaptiveColumns
        testID={testID + '-panels'}
        primary={
          <View style={styles.page}>
            <PageHeading>{title}</PageHeading>
            {children}
          </View>
        }
      />
    </NavigationRouteScrollView>
  );
}

/** The list owns only plain connection states; credential forms mount on their own routes. */
export function SettingsAccountsRoute({
  active,
  chatGPTServices,
  onOpen,
  readApiStatus = readLocalApiStatus,
}: {
  readonly active: boolean;
  readonly chatGPTServices?: ChatGPTServices;
  readonly onOpen: (route: SettingsAccountDetailRoute) => void;
  readonly readApiStatus?: typeof readLocalApiStatus;
}) {
  useAccountPageNavigation();
  const [states, setStates] = useState<{
    owner?: ChatGPTServices;
    values: Partial<Record<ProviderId, ConnectionState>>;
  }>(() => ({ owner: chatGPTServices, values: {} }));
  useEffect(() => {
    if (!active) return;
    let current = true;
    for (const { id } of providers) {
      function publish(status: ConnectionState) {
        if (!current) return;
        setStates(previous => ({
          owner: chatGPTServices,
          values: {
            ...(previous.owner === chatGPTServices ? previous.values : {}),
            [id]: status,
          },
        }));
      }
      Promise.resolve()
        .then(() =>
          id === 'chatgpt'
            ? readExternalChatGPTConnection(chatGPTServices)
            : readApiStatus(id),
        )
        .then(
          connected => publish(connected ? 'connected' : 'disconnected'),
          () => publish('unavailable'),
        );
    }
    return () => {
      current = false;
    };
  }, [active, chatGPTServices, readApiStatus]);

  return (
    <AccountPage
      title={t('settings.externalProviders')}
      testID="settings-accounts-screen"
    >
      <View
        style={settingsListSurface}
        testID="settings-external-provider-list"
      >
        {providers.map(({ id, name }, index) => {
          const value =
            (states.owner === chatGPTServices
              ? states.values[id]
              : undefined) ?? 'checking';
          const status = t(`provider.accounts.status.${value}`);
          return (
            <SettingsRouteRow
              key={id}
              testID={`settings-external-provider-${id}`}
              title={name}
              symbol="link"
              tone="neutral"
              last={index === providers.length - 1}
              accessibilityLabel={t('provider.accounts.rowLabel', {
                name,
                status,
              })}
              accessory={<AppText style={styles.status}>{status}</AppText>}
              onPress={() => {
                if (active) onOpen(`settings-account-${id}`);
              }}
            />
          );
        })}
      </View>
    </AccountPage>
  );
}

export function SettingsApiAccountRoute({
  route,
  active = true,
  ownership,
}: {
  readonly route: Exclude<
    SettingsAccountDetailRoute,
    'settings-account-chatgpt'
  >;
  readonly active?: boolean;
  readonly ownership?: NavigationRouteOwnership;
}) {
  useAccountPageNavigation();
  const id = route.slice('settings-account-'.length);
  const provider = providers.find(candidate => candidate.id === id);
  if (!provider) return null;
  const descriptor = apiKeyProviders.find(candidate => candidate.id === id);
  return (
    <AccountPage title={provider.name} testID="settings-api-account-screen">
      {id === 'openai-api' ? (
        <OpenAIApiKeyAccountCard hideHeading />
      ) : descriptor ? (
        <RegistryApiKeyAccountCard
          store={apiKeyCredentialStore(descriptor)}
          active={active}
          ownership={ownership}
          hideHeading
        />
      ) : null}
    </AccountPage>
  );
}

const styles = StyleSheet.create({
  page: {
    ...settingsPageStyles.inset,
    gap: appSpacing.xl,
    paddingBottom: appSpacing.xl,
  },
  status: { color: appColors.secondary, flexShrink: 1, maxWidth: '45%' },
});
