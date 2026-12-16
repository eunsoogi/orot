import { OPENAI_RESPONSES_PROVIDER_ID } from '../openAiResponses/openAiResponsesIdentity';
import {
  connectedFeatureCatalogs,
  FeatureCatalogRefreshButton,
  SettingsFeatureCatalogAction,
} from './SettingsFeatureCatalogAction';
import type { ApiKeyCatalogControls } from '../apiKey/useApiKeySelectionOptions';
import { useState, type ReactNode } from 'react';
import { FeatureModelCatalogIssue } from './FeatureModelCatalogIssue';
import { isGeminiDecisionsModel } from '../geminiDecisions/geminiDecisionsIdentity';
import { geminiDietDecisionsFamily } from '../geminiDecisions/geminiDietPhotoAdapter';
import { t } from '../../i18n';
import {
  apiKeyProviderDescriptor,
  apiKeyProviders,
} from '../apiKey/apiKeyProviderRegistry';
import { isCalendarDecisionsProvider } from '../calendarDecisions/calendarDecisionsIdentity';
import {
  calendarDecisionsModelLabel,
  calendarDecisionsProviderLabel,
} from '../../calendarModelSettings/calendarDecisionsPresentation';
import { APPLE_PCC_PROVIDER_ID } from './privateCloudCompute';
import { FeatureModelSelectors } from './FeatureModelSelectors';
import type {
  ChatGPTAccountSetup,
  ProviderSelection,
  ProviderSelectionOption,
} from './types';

function family(providerId: string, item?: ProviderSelectionOption) {
  if (providerId === OPENAI_RESPONSES_PROVIDER_ID)
    return { id: providerId, label: 'OpenAI API - Responses' };
  if (isCalendarDecisionsProvider(providerId))
    return { id: 'calendar-decisions', label: calendarDecisionsProviderLabel };
  if (providerId.startsWith('apple-')) return { id: 'apple', label: 'Apple' };
  if (providerId.startsWith('chatgpt-plan:'))
    return { id: 'chatgpt', label: 'ChatGPT' };
  const descriptor = apiKeyProviderDescriptor(providerId);
  return item?.catalogGroup
    ? { id: item.catalogGroup.id, label: item.catalogGroup.title }
    : descriptor
      ? { id: descriptor.id, label: descriptor.displayName }
      : item
        ? { id: providerId, label: item.provider.displayName }
        : undefined;
}

const selectionKey = (value: ProviderSelection) =>
  JSON.stringify([value.providerId, value.modelId]);
const keyOf = (option: ProviderSelectionOption) =>
  selectionKey({ providerId: option.provider.id, modelId: option.modelId });

function modelLabel(option: ProviderSelectionOption) {
  return isCalendarDecisionsProvider(option.provider.id)
    ? calendarDecisionsModelLabel
    : option.provider.id === APPLE_PCC_PROVIDER_ID
      ? t('modelSettings.applePccChoice')
      : option.displayName;
}
const planFamily = { id: 'chatgpt', label: 'ChatGPT' };

/** Read-only catalog options can name a saved model, never confirm a new pair. */
export function FeatureLanguageModelPicker({
  testID,
  options,
  cached = [],
  saved,
  pending,
  disabled,
  active,
  allows,
  onChoose,
  onEngage,
  chatGPTSetup,
  extraCatalogAction,
  extraCatalogIssue,
  extraFamily,
  photoKind,
  showDisconnectedFamilies = false,
  apiKeyCatalog,
}: {
  readonly testID: string;
  readonly options: readonly ProviderSelectionOption[];
  readonly cached?: readonly ProviderSelectionOption[];
  readonly saved: ProviderSelection | null;
  readonly pending?: ProviderSelectionOption | null;
  readonly disabled?: boolean;
  readonly active?: boolean;
  readonly allows: (option: ProviderSelectionOption) => boolean;
  readonly onChoose: (option: ProviderSelectionOption) => void;
  readonly onEngage: () => void;
  readonly chatGPTSetup?: ChatGPTAccountSetup;
  readonly extraCatalogAction?: ReactNode;
  readonly extraCatalogIssue?: string;
  readonly apiKeyCatalog?: ApiKeyCatalogControls;
  readonly extraFamily?: { id: string; label: string };
  readonly photoKind?: 'diet' | 'menu';
  readonly showDisconnectedFamilies?: boolean;
}) {
  const [chosenFamily, setChosenFamily] = useState<string>();
  const otherPhotoFamily =
    photoKind === 'diet'
      ? OPENAI_RESPONSES_PROVIDER_ID
      : photoKind === 'menu'
        ? 'calendar-decisions'
        : undefined;
  const choices = new Map(
    [...cached, ...options]
      .filter(
        option =>
          !otherPhotoFamily ||
          family(option.provider.id, option)?.id !== otherPhotoFamily,
      )
      .map(option => [keyOf(option), option]),
  );
  const selectedKey = pending ? keyOf(pending) : saved && selectionKey(saved);
  const selected = (selectedKey && choices.get(selectedKey)) || undefined;
  const selectedFamily = selected
    ? family(selected.provider.id, selected)
    : saved &&
        (photoKind === 'diet' || showDisconnectedFamilies) &&
        isGeminiDecisionsModel(saved.providerId, saved.modelId)
      ? geminiDietDecisionsFamily
      : saved && family(saved.providerId);
  const refreshChatGPT = Boolean(
    chatGPTSetup?.accounts.some(
      item => item.hasDirectPlanAccess && !item.requiresSignIn,
    ) && chatGPTSetup.onRefreshCatalog,
  );
  const apiCatalogs = connectedFeatureCatalogs(apiKeyCatalog);
  const groups = new Map<
    string,
    { id: string; label: string; disabled?: boolean }
  >();
  for (const option of choices.values()) {
    const group = family(option.provider.id, option);
    if (group) groups.set(group.id, group);
  }
  for (const group of [
    selectedFamily,
    refreshChatGPT ? planFamily : undefined,
    extraFamily,
    ...apiCatalogs,
  ])
    if (group && group.id !== otherPhotoFamily) groups.set(group.id, group);
  const tracksFamilyAvailability = photoKind || showDisconnectedFamilies;
  if (tracksFamilyAvailability) {
    const openAiFamily =
      photoKind === 'menu'
        ? { id: OPENAI_RESPONSES_PROVIDER_ID, label: 'OpenAI API - Responses' }
        : { id: 'calendar-decisions', label: calendarDecisionsProviderLabel };
    const refreshable = new Set([
      ...(refreshChatGPT ? [planFamily.id] : []),
      ...(extraFamily && extraCatalogAction ? [extraFamily.id] : []),
      ...apiCatalogs.map(item => item.id),
    ]);
    const eligible = new Set(
      options.filter(allows).map(item => family(item.provider.id, item)?.id),
    );
    for (const group of [
      planFamily,
      openAiFamily,
      ...(photoKind === 'menu' ? [] : [geminiDietDecisionsFamily]),
      ...apiKeyProviders.map(item => ({
        id: item.id,
        label: item.displayName,
      })),
      ...groups.values(),
    ]) {
      groups.set(group.id, {
        id: group.id,
        label: group.label,
        disabled: !refreshable.has(group.id) && !eligible.has(group.id),
      });
    }
  }
  const provider =
    groups.get(chosenFamily ?? '') ?? groups.get(selectedFamily?.id ?? '');
  const models = [...choices.values()]
    .filter(option => family(option.provider.id, option)?.id === provider?.id)
    .map(option => ({
      id: keyOf(option),
      label: modelLabel(option),
      disabled: !options.includes(option) || !allows(option),
    }));
  const model =
    selectedKey && provider?.id === selectedFamily?.id
      ? {
          id: selectedKey,
          label: selected ? modelLabel(selected) : (saved?.modelId ?? ''),
        }
      : undefined;
  const plan =
    provider?.id === 'chatgpt' && refreshChatGPT ? chatGPTSetup : undefined;
  const catalogAction =
    plan && plan.onRefreshCatalog ? (
      <FeatureCatalogRefreshButton
        provider="ChatGPT"
        busy={plan.busy || plan.signingIn || plan.signingOut}
        disabled={plan.actionDisabled}
        onRefresh={plan.onRefreshCatalog}
        testID="settings-provider-load-models"
      />
    ) : (
      provider &&
      ((provider.id === extraFamily?.id ? extraCatalogAction : undefined) ??
        (apiCatalogs.some(item => item.id === provider.id) ? (
          <SettingsFeatureCatalogAction
            catalog={apiKeyCatalog}
            family={provider.id}
          />
        ) : null))
    );
  return (
    <FeatureModelSelectors
      testID={testID}
      provider={provider}
      model={model}
      providers={[...groups.values()]}
      models={models}
      active={active}
      disabled={disabled}
      onEngage={onEngage}
      onProvider={id => {
        const group = groups.get(id);
        if (!tracksFamilyAvailability || (group && !group.disabled))
          setChosenFamily(id);
      }}
      onModel={key => {
        const option = choices.get(key);
        if (
          option &&
          (!tracksFamilyAvailability ||
            family(option.provider.id, option)?.id === provider?.id) &&
          options.includes(option) &&
          allows(option)
        )
          onChoose(option);
      }}
      catalogAction={catalogAction}
      catalogStatus={
        plan?.catalogRefreshIssue ? (
          <FeatureModelCatalogIssue message={plan.catalogRefreshIssue} />
        ) : provider && provider.id === extraFamily?.id && extraCatalogIssue ? (
          <FeatureModelCatalogIssue message={extraCatalogIssue} />
        ) : null
      }
    />
  );
}
