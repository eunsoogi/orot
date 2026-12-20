import {
  decisionsFamily,
  featureModelFamily as family,
  responsesFamily,
  vendorFamilies,
  type FeatureModelRoute,
} from './featureModelPickerFamilies';
import { FeatureCatalogRefreshButton } from './SettingsFeatureCatalogAction';
import type { ApiKeyCatalogControls } from '../apiKey/useApiKeySelectionOptions';
import { useState, type ReactNode } from 'react';
import { FeatureModelCatalogIssue } from './FeatureModelCatalogIssue';
import { isCatalogDecisionsModel } from '../apiKey/closedDecisions/identity';
import { classifiedCatalogProvider } from '../apiKey/apiKeyPickerRoutes';
import { catalogDietDecisionsFamily } from '../apiKey/closedDecisions/dietPhotoAdapter';
import { t } from '../../i18n';
import {
  isCalendarDecisionsProvider,
  isCalendarDecisionsSelection,
} from '../calendarDecisions/calendarDecisionsIdentity';
import { OPENAI_RESPONSES_PROVIDER_ID } from '../openAiResponses/openAiResponsesIdentity';
import { calendarDecisionsModelLabel } from '../../calendarModelSettings/calendarDecisionsPresentation';
import { APPLE_PCC_PROVIDER_ID } from './privateCloudCompute';
import { FeatureModelSelectors } from './FeatureModelSelectors';
import type {
  ChatGPTAccountSetup,
  ProviderSelection,
  ProviderSelectionOption,
} from './types';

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
  feature,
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
  readonly feature: FeatureModelRoute;
}) {
  const [chosenFamily, setChosenFamily] = useState<string>();
  const classification = feature === 'diet' || feature === 'calendar';
  const includesFamily = (id?: string) =>
    classification
      ? id !== responsesFamily.id && id !== classifiedCatalogProvider
      : id !== decisionsFamily.id && id !== catalogDietDecisionsFamily.id;
  const choices = new Map(
    [...cached, ...options]
      .filter(option => includesFamily(family(option.provider.id, option)?.id))
      .map(option => [keyOf(option), option]),
  );
  const selectedKey = pending ? keyOf(pending) : saved && selectionKey(saved);
  const selected = (selectedKey && choices.get(selectedKey)) || undefined;
  const selectedFamily = selected
    ? family(selected.provider.id, selected)
    : saved &&
        classification &&
        isCatalogDecisionsModel(saved.providerId, saved.modelId)
      ? catalogDietDecisionsFamily
      : saved && family(saved.providerId);
  const refreshChatGPT = Boolean(
    chatGPTSetup?.accounts.some(
      item => item.hasDirectPlanAccess && !item.requiresSignIn,
    ) && chatGPTSetup.onRefreshCatalog,
  );
  const apiCatalogs = vendorFamilies.flatMap(choice => {
    const state = apiKeyCatalog?.states?.[choice.id];
    return state && state.status !== 'disconnected'
      ? [
          {
            ...(classification && choice.id === classifiedCatalogProvider
              ? catalogDietDecisionsFamily
              : choice),
            credential: choice.id,
          },
        ]
      : [];
  });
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
    if (group && includesFamily(group.id)) groups.set(group.id, group);
  const refreshable = new Set([
    ...(refreshChatGPT ? [planFamily.id] : []),
    ...(extraFamily && extraCatalogAction ? [extraFamily.id] : []),
    ...apiCatalogs.map(item => item.id),
  ]);
  const eligible = new Set(
    options.filter(allows).map(item => family(item.provider.id, item)?.id),
  );
  for (const group of [
    ...(feature === 'conversation' ? [] : [planFamily]),
    classification ? decisionsFamily : responsesFamily,
    ...(classification ? [catalogDietDecisionsFamily] : []),
    ...vendorFamilies,
    ...groups.values(),
  ]) {
    if (includesFamily(group.id))
      groups.set(group.id, {
        ...group,
        disabled: !refreshable.has(group.id) && !eligible.has(group.id),
      });
  }
  const provider =
    groups.get(chosenFamily ?? '') ?? groups.get(selectedFamily?.id ?? '');
  const models = [...choices.values()]
    .filter(option => {
      const id = option.provider.id;
      const sharedOpenAi =
        id === OPENAI_RESPONSES_PROVIDER_ID || isCalendarDecisionsProvider(id);
      // A cached OpenAI choice can supply the saved label, not a chooser row.
      return (
        family(id, option)?.id === provider?.id &&
        (!sharedOpenAi || options.includes(option))
      );
    })
    .map(option => ({
      id: keyOf(option),
      label: modelLabel(option),
      disabled: !options.includes(option) || !allows(option),
    }));
  const model =
    selectedKey && provider?.id === selectedFamily?.id
      ? {
          id: selectedKey,
          label: selected
            ? modelLabel(selected)
            : saved && isCalendarDecisionsSelection(saved)
              ? calendarDecisionsModelLabel
              : (saved?.modelId ?? ''),
        }
      : undefined;
  const plan =
    provider?.id === 'chatgpt' && refreshChatGPT ? chatGPTSetup : undefined;
  const apiCatalog = apiCatalogs.find(item => item.id === provider?.id);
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
        (apiCatalog && apiKeyCatalog ? (
          <FeatureCatalogRefreshButton
            provider={apiCatalog.label}
            busy={apiKeyCatalog.refreshing}
            onRefresh={() => apiKeyCatalog.refresh(apiCatalog.credential)}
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
        if (group && !group.disabled) setChosenFamily(id);
      }}
      onModel={key => {
        const option = choices.get(key);
        if (
          option &&
          family(option.provider.id, option)?.id === provider?.id &&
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
