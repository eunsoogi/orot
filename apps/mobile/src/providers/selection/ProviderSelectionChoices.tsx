import { useContext } from 'react';
import { APPLE_PCC_PROVIDER_ID } from './privateCloudCompute';
import { View } from 'react-native';
import { AppText as Text } from '../../layout/AppText';
import { providerSettingsStyles as styles } from '../../layout/providerSettingsPresentation';
import { AdaptiveColumns } from '../../layout/AdaptiveColumns';
import { AdaptiveColumnsMeasurementRoot } from '../../layout/AdaptiveColumnsMeasurementRoot';
import { ProviderCatalogAccount } from './ProviderCatalogAccount';
import { ApiCatalogAccount } from './ApiCatalogAccount';
import {
  apiCatalogConnectionLabel,
  apiCatalogDisplayGroups,
  apiCatalogDisplayNotice,
} from './apiCatalogDisplay';
import { t } from '../../i18n';
import type { ApiKeyCatalogControls } from '../apiKey/useApiKeySelectionOptions';
import ProviderSelectionOptionCard from './ProviderSelectionOptionCard';
import type {
  ProviderSelectionOption,
  ChatGPTAccountSetup,
  ProviderSelectionPresentation,
  ProviderSelectionRequirements,
} from './types';

interface ProviderSelectionChoicesProps {
  readonly options: readonly ProviderSelectionOption[];
  readonly loading: boolean;
  readonly saving: boolean;
  readonly preferredProviderId?: string;
  readonly cachedOptions?: readonly ProviderSelectionOption[];
  readonly selectedOption: ProviderSelectionOption | undefined;
  readonly pendingOption: ProviderSelectionOption | null;
  readonly requirements: ProviderSelectionRequirements;
  readonly presentation?: ProviderSelectionPresentation;
  readonly followsSiblingSummary?: boolean;
  readonly onChoose: (option: ProviderSelectionOption) => void;
  readonly chatGPTSetup?: ChatGPTAccountSetup;
  readonly apiKeyCatalog?: ApiKeyCatalogControls;
}

/** Name the local and subscription boundaries without changing screen-owned selection. */
export function ProviderSelectionChoices({
  options,
  loading,
  saving,
  selectedOption,
  preferredProviderId,
  cachedOptions = [],
  pendingOption,
  requirements,
  presentation = 'feature',
  followsSiblingSummary = false,
  onChoose,
  chatGPTSetup,
  apiKeyCatalog,
}: ProviderSelectionChoicesProps) {
  const modelTabViewport = useContext(AdaptiveColumnsMeasurementRoot);
  const selected = pendingOption ?? selectedOption;
  const preferred =
    preferredProviderId ??
    (presentation === 'settings-provider'
      ? selectedOption?.provider.id
      : undefined);
  // Apple rows, ChatGPT rows and each connected API account form separate groups.
  const groupOf = (option: ProviderSelectionOption) =>
    option.privacyBoundary === 'on-device' ||
    option.provider.id === APPLE_PCC_PROVIDER_ID
      ? 'local'
      : (option.catalogGroup?.id ?? 'chatgpt');
  const connectedFirst =
    preferred?.startsWith('chatgpt-plan:') ||
    options.some(
      option =>
        option.provider.id === preferred && groupOf(option) === 'chatgpt',
    );
  const readOnly = cachedOptions.filter(
    cached =>
      !options.some(
        option =>
          option.provider.id === cached.provider.id &&
          (!cached.catalogGroup || option.modelId === cached.modelId),
      ),
  );
  const apiGroups = apiCatalogDisplayGroups(
    [...options, ...readOnly],
    apiKeyCatalog?.states,
  );
  const cards = (group: string) =>
    [...options, ...readOnly].map((option, index) =>
      groupOf(option) === group ? (
        <ProviderSelectionOptionCard
          key={`${option.provider.id}:${option.modelId}`}
          disabled={
            loading ||
            saving ||
            readOnly.includes(option) ||
            (group === 'chatgpt' &&
              Boolean(chatGPTSetup?.busy || chatGPTSetup?.statusIsError))
          }
          presentationOnly={readOnly.includes(option)}
          index={index}
          onPress={() => onChoose(option)}
          option={option}
          hideLocalSubtitle={presentation === 'settings-provider'}
          requirements={requirements}
          selected={
            selected?.provider.id === option.provider.id &&
            selected.modelId === option.modelId
          }
        />
      ) : null,
    );
  const localPanel = (
    <View
      style={[
        styles.section,
        followsSiblingSummary && styles.firstSectionAfterSiblingSummary,
      ]}
      testID={
        presentation === 'settings-provider'
          ? 'settings-provider-local-panel'
          : 'provider-selection-local-panel'
      }
    >
      <Text accessibilityRole="header" style={styles.heading}>
        Apple
      </Text>
      {cards('local')}
    </View>
  );
  const showConnectedPanel =
    chatGPTSetup !== undefined ||
    [...options, ...readOnly].some(option => groupOf(option) === 'chatgpt');
  // Like a saved ChatGPT choice, a saved API-key choice moves its section to the top.
  const preferredGroup = [...options, ...readOnly].find(
    option => option.provider.id === preferred && option.catalogGroup,
  )?.catalogGroup?.id;
  const apiPanel = (
    group: NonNullable<ProviderSelectionOption['catalogGroup']>,
  ) => {
    const state = apiKeyCatalog?.states?.[group.id];
    const notice = apiCatalogDisplayNotice(
      state,
      readOnly.some(option => option.catalogGroup?.id === group.id),
    );
    return (
      <View
        key={group.id}
        style={styles.section}
        testID={`${presentation === 'settings-provider' ? 'settings-provider' : 'provider-selection'}-api-panel-${group.id}`}
      >
        <Text accessibilityRole="header" style={styles.heading}>
          {group.title}
        </Text>
        <View style={styles.catalogAccount}>
          {/* A retained API group can still refresh without proving a current connection. */}
          <ApiCatalogAccount
            provider={{ displayName: group.title }}
            connected
            statusLabel={
              presentation === 'settings-provider'
                ? apiCatalogConnectionLabel(
                    state,
                    loading || apiKeyCatalog?.refreshing === true,
                  )
                : undefined
            }
            busy={(apiKeyCatalog?.refreshing ?? false) || saving}
            refresh={apiKeyCatalog?.refresh}
            refreshLabel={t('modelSettings.refreshProviderModels', {
              provider: group.title,
            })}
            testIDPrefix={group.id}
            onOpenAccounts={saving ? undefined : chatGPTSetup?.onOpenAccounts}
          />
          {notice ? (
            <Text accessibilityLiveRegion="polite" style={styles.secondary}>
              {notice}
            </Text>
          ) : null}
          {cards(group.id)}
        </View>
      </View>
    );
  };
  const leadingApiPanel = apiGroups
    .filter(group => group.id === preferredGroup)
    .map(apiPanel);
  const apiPanels = apiGroups
    .filter(group => group.id !== preferredGroup)
    .map(apiPanel);
  const connectedPanel = showConnectedPanel ? (
    <View
      style={styles.section}
      testID={
        presentation === 'settings-provider'
          ? 'settings-provider-connected-panel'
          : 'provider-selection-connected-panel'
      }
    >
      <Text accessibilityRole="header" style={styles.heading}>
        ChatGPT
      </Text>
      <View style={styles.catalogAccount}>
        {chatGPTSetup ? <ProviderCatalogAccount setup={chatGPTSetup} /> : null}
        {cards('chatgpt')}
      </View>
    </View>
  ) : null;

  if (presentation === 'settings-provider' || presentation === 'feature') {
    // A content-sized wrapper keeps the measured catalog from pushing its summary to the bottom.
    return (
      <View testID="provider-choices-content">
        <AdaptiveColumns
          // Both settings catalog wrappers stretch to the tab viewport without horizontal padding.
          measurementRoot={
            presentation === 'settings-provider' ? modelTabViewport : null
          }
          primary={
            <View>
              {leadingApiPanel}
              {connectedFirst ? connectedPanel : localPanel}
              {connectedFirst ? localPanel : connectedPanel}
              {apiPanels}
            </View>
          }
          testID={
            presentation === 'settings-provider'
              ? 'settings-provider-panels'
              : 'provider-selection-feature-panels'
          }
        />
      </View>
    );
  }

  return (
    <>
      {leadingApiPanel}
      {connectedFirst ? connectedPanel : localPanel}
      {connectedFirst ? localPanel : connectedPanel}
      {apiPanels}
    </>
  );
}
