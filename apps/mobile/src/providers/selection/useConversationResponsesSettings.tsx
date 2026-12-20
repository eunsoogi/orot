import { useEffect, useMemo } from 'react';
import {
  hasConversationResponsesTransport,
  loadConversationResponsesOptions,
} from '../openAiResponses/openAiResponsesConversationOptions';
import { FeatureCatalogRefreshButton } from './SettingsFeatureCatalogAction';
import { responsesFamily } from './featureModelPickerFamilies';
import { useOpenAiResponsesCatalog } from './useOpenAiResponsesCatalog';
import { refreshSavedTextModel } from './savedTextModel';
import type { ProviderSelectionOption, ProviderSelectionStore } from './types';

/** Keep the shared account catalogue separate from the menu image-only adapter. */
export function useConversationResponsesSettings(
  enabled: boolean | undefined,
  standard: readonly ProviderSelectionOption[],
  pccOption: ProviderSelectionOption | null,
  apiKeyOptions: readonly ProviderSelectionOption[],
  {
    store,
    refreshSaved,
  }: { readonly store: ProviderSelectionStore; readonly refreshSaved: boolean },
) {
  useEffect(() => {
    if (!refreshSaved) return;
    let active = true;
    refreshSavedTextModel(store, apiKeyOptions, () => active).catch(
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [store, apiKeyOptions, refreshSaved]);
  const responses = useOpenAiResponsesCatalog(
    enabled === true,
    hasConversationResponsesTransport,
    loadConversationResponsesOptions,
  );
  const options = useMemo(
    () => [
      ...standard,
      ...(pccOption ? [pccOption] : []),
      ...apiKeyOptions,
      ...responses.catalog,
    ],
    [standard, pccOption, apiKeyOptions, responses.catalog],
  );
  const responsesPicker = responses.connected
    ? {
        extraFamily: responsesFamily,
        extraCatalogAction: (
          <FeatureCatalogRefreshButton
            provider={responsesFamily.label}
            busy={responses.refreshing}
            onRefresh={responses.refresh}
            testID="conversation-responses-refresh"
          />
        ),
      }
    : undefined;
  return { options, responsesPicker };
}
