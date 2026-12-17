import { useIsFocused } from '@react-navigation/native';
import { useMemo, type ComponentProps } from 'react';
import { useOpenAiResponsesCatalog } from './useOpenAiResponsesCatalog';
import { FeatureDietModelPanel } from './FeatureDietModelPanel';
import { FeatureCatalogRefreshButton } from './SettingsFeatureCatalogAction';
import {
  hasMenuResponsesTransport,
  loadMenuResponsesOptions,
} from '../openAiResponses/openAiResponsesMenuAdapter';
import { OPENAI_RESPONSES_PROVIDER_ID } from '../openAiResponses/openAiResponsesIdentity';

const responsesFamily = {
  id: OPENAI_RESPONSES_PROVIDER_ID,
  label: 'OpenAI API (Responses)',
};

export function FeatureMenuModelPanel(
  props: Omit<ComponentProps<typeof FeatureDietModelPanel>, 'kind' | 'extras'>,
) {
  const { enabled, connected, refreshing, catalog, refresh } =
    useOpenAiResponsesCatalog(
      useIsFocused(),
      hasMenuResponsesTransport,
      loadMenuResponsesOptions,
    );
  const options = useMemo(
    () => (enabled ? [...props.options, ...catalog] : props.options),
    [enabled, props.options, catalog],
  );
  return (
    <FeatureDietModelPanel
      {...props}
      options={options}
      kind="menu"
      extras={
        enabled && connected
          ? {
              extraFamily: responsesFamily,
              extraCatalogAction: (
                <FeatureCatalogRefreshButton
                  provider={responsesFamily.label}
                  busy={refreshing}
                  disabled={props.section.disabled}
                  onRefresh={refresh}
                  testID="menu-responses-model-refresh"
                />
              ),
            }
          : undefined
      }
    />
  );
}
