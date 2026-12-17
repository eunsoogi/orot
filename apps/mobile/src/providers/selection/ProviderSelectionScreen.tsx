import { FeatureModelSettingsSections } from './FeatureModelSettingsSections';
import { FeatureLanguageModelPicker } from './FeatureLanguageModelPicker';
import { AppText as Text } from '../../layout/AppText';
import { useSavedSearchChoices } from './useSavedSearchChoices';
import { useConversationModelConfirmation } from './useConversationModelConfirmation';
import { useEffect, useMemo, useState } from 'react';
import { ProviderSelectionViewport } from './ProviderSelectionViewport';
import ChatGPTAccountSetupCard from './ChatGPTAccountSetupCard';
import { LegacyProviderSelectionPanel } from './LegacyProviderSelectionPanel';
import { ProviderSelectionFooter } from './ProviderSelectionFooter';
import {
  providerSelectionScreenStyles as styles,
  selectionSummaryMessage,
  canShowRemoteSelectionSummary,
} from './providerSelectionScreenPresentation';
import {
  findSelectedOption,
  resolveProviderSelection,
} from './providerSelection';
import type { ProviderSelectionScreenProps } from './ProviderSelectionScreenProps';
import { useProviderSelectionNavigationState } from './providerSelectionNavigationState';
import type { ProviderSelection, ProviderSelectionOption } from './types';
import { savedApiKeySelectionOption } from '../apiKey/apiKeySelectionOptions';
import { calendarCapableOptions } from '../../calendarModelSettings/calendarCapableOptions';
export default function ProviderSelectionScreen({
  presentation = 'feature',
  featureSections,
  screenTitle,
  screenIntroduction,
  navigationRouteKey,
  options,
  cachedOptions = [],
  requirements,
  selectionStore,
  chatGPTSetup,
  apiKeyCatalog,
  responsesPicker,
  onBack,
  onSelectionCommitted,
  onNavigationStateChange,
}: ProviderSelectionScreenProps) {
  const search = useSavedSearchChoices(selectionStore);
  const [savedSelection, setSavedSelection] =
    useState<ProviderSelection | null>(null);
  const [pendingOption, setPendingOption] =
    useState<ProviderSelectionOption | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const publishNavigationState = useProviderSelectionNavigationState(
    onNavigationStateChange,
  );
  useEffect(() => {
    let mounted = true;
    selectionStore
      .load()
      .then(selection => {
        if (mounted) setSavedSelection(selection);
      })
      .catch(() => {
        if (mounted) setLoadError(true);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [selectionStore]);
  const resolution = resolveProviderSelection(
    savedSelection,
    options,
    requirements,
  );
  const calendarOptions = useMemo(
    () => calendarCapableOptions(options),
    [options],
  );
  const savedApiOption = apiKeyCatalog
    ? savedApiKeySelectionOption(savedSelection, apiKeyCatalog.states)
    : undefined;
  const displayedCache = savedApiOption
    ? [...cachedOptions, savedApiOption]
    : cachedOptions;
  const selectedOption =
    findSelectedOption(options, savedSelection) ??
    findSelectedOption(displayedCache, savedSelection);
  const pendingSelection = pendingOption
    ? { providerId: pendingOption.provider.id, modelId: pendingOption.modelId }
    : null;
  const pendingResolution = pendingSelection
    ? resolveProviderSelection(pendingSelection, options, requirements)
    : null;
  const currentPendingOption = findSelectedOption(options, pendingSelection);
  const confirmationOption = currentPendingOption ?? pendingOption;
  const { unifiedReview, selectedFile, confirmSelection, disclosureSheet } =
    useConversationModelConfirmation({
      presentation,
      navigationRouteKey,
      selectionStore,
      onSelectionCommitted,
      pendingSelection,
      pendingResolution,
      currentPendingOption,
      confirmationOption,
      searchChoices: search.choices,
      mealGeneration: search.mealGeneration,
      saving,
      setSaving,
      setSaveError,
      setSavedSelection,
      setPendingOption,
      publishNavigationState,
    });
  const selectionMessage = selectionSummaryMessage({
    loading,
    loadError,
    available: resolution.ok,
    displayName: selectedOption?.displayName,
    savedModelId: savedSelection?.modelId,
    presentation,
  });
  const choose = (option: ProviderSelectionOption) => {
    publishNavigationState(
      { hasPendingSelection: true, isSavingSelection: false },
      true,
    );
    const sameTarget =
      unifiedReview &&
      option.provider.id === savedSelection?.providerId &&
      option.modelId === savedSelection.modelId;
    search.choose(option, sameTarget, unifiedReview);
    selectedFile.choose(option, sameTarget);
    setPendingOption(option);
    setSaveError(false);
  };
  const footer = (registerActions: boolean) =>
    presentation === 'settings-accounts' ? null : (
      <ProviderSelectionFooter
        registerActions={registerActions}
        showSummary={!featureSections && presentation !== 'settings-provider'}
        featureLayout={featureSections}
        inlineConsent={!unifiedReview}
        searchChoices={unifiedReview ? undefined : search.choices}
        searchReviewStatus={search.status}
        onSearchChoices={search.change}
        selectedFile={unifiedReview ? selectedFile : undefined}
        message={selectionMessage}
        saveError={saveError}
        remoteAvailable={canShowRemoteSelectionSummary(options)}
        resolution={pendingResolution}
        onCancel={() => {
          publishNavigationState(
            { hasPendingSelection: false, isSavingSelection: false },
            true,
          );
          search.choose();
          selectedFile.choose();
          setPendingOption(null);
        }}
        onConfirm={() => {
          if (search.canConfirm()) confirmSelection();
        }}
        option={pendingOption ? confirmationOption : null}
        saving={saving}
      />
    );
  return (
    <ProviderSelectionViewport
      presentation={presentation}
      featureSections={featureSections}
      navigationRouteKey={navigationRouteKey}
      screenTitle={screenTitle}
      screenIntroduction={screenIntroduction}
      onBack={onBack}
      overlay={disclosureSheet}
    >
      {chatGPTSetup && presentation === 'settings-accounts' ? (
        <ChatGPTAccountSetupCard setup={chatGPTSetup} />
      ) : null}
      {presentation === 'settings-provider' && loadError ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {selectionMessage}
        </Text>
      ) : null}
      {featureSections ? (
        <FeatureModelSettingsSections
          conversationLocked={saving || pendingOption !== null}
          renderConversation={section => (
            <>
              <FeatureLanguageModelPicker
                testID="conversation-feature-model"
                feature="conversation"
                {...responsesPicker}
                options={options}
                cached={displayedCache}
                saved={savedSelection}
                pending={pendingOption}
                disabled={loading || saving || section.disabled}
                allows={option =>
                  resolveProviderSelection(
                    { providerId: option.provider.id, modelId: option.modelId },
                    options,
                    requirements,
                  ).ok
                }
                onChoose={choose}
                active={section.active}
                onEngage={section.onEngage}
                chatGPTSetup={chatGPTSetup}
                apiKeyCatalog={apiKeyCatalog}
              />
              {footer(section.active)}
            </>
          )}
          calendar={{ options: calendarOptions, chatGPTSetup, apiKeyCatalog }}
          diet={{
            options,
            cached: displayedCache,
            chatGPTSetup,
            apiKeyCatalog,
          }}
          onState={publishNavigationState}
        />
      ) : (
        <LegacyProviderSelectionPanel
          {...{
            presentation,
            calendarOptions,
            chatGPTSetup,
            apiKeyCatalog,
            saving,
            pendingOption,
            savedSelection,
            options,
            loading,
            requirements,
            selectedOption,
          }}
          cachedOptions={displayedCache}
          onCalendarStateChange={publishNavigationState}
          onChoose={choose}
        >
          {footer(true)}
        </LegacyProviderSelectionPanel>
      )}
    </ProviderSelectionViewport>
  );
}
