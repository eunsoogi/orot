import { catalogCalendarOptionCurrent } from '../providers/apiKey/closedDecisions/calendarOption';
import { isCatalogDecisionsModel } from '../providers/apiKey/closedDecisions/identity';
import { FeatureCatalogRefreshButton } from '../providers/selection/SettingsFeatureCatalogAction';
import { FeatureLanguageModelPicker } from '../providers/selection/FeatureLanguageModelPicker';
import { resolveProviderSelection } from '../providers/selection/providerSelection';
import type {
  ProviderSelection,
  ProviderSelectionOption,
} from '../providers/selection/types';
import type { CalendarModelSettingsPanelProps } from './CalendarModelSettingsPanel.types';
import { calendarModelRequirements as requirements } from './CalendarApiCatalogChoices';
import { calendarDecisionsProviderLabel } from './calendarDecisionsPresentation';
import { calendarApiProvider } from './calendarCatalogCache';
import { LegacyCalendarModelCatalog } from './LegacyCalendarModelCatalog';

type Data = Pick<
  CalendarModelSettingsPanelProps,
  'options' | 'chatGPTSetup' | 'apiKeyCatalog'
> & {
  readonly all: readonly ProviderSelectionOption[];
  readonly displayedApiOptions: readonly ProviderSelectionOption[];
  readonly apiOptions: readonly ProviderSelectionOption[];
  readonly allowsOpenAiChoice: (option: ProviderSelectionOption) => boolean;
  readonly saved: ProviderSelection | null;
  readonly pending: ProviderSelectionOption | null;
  readonly savedReadOnly?: ProviderSelectionOption;
  readonly savedOption?: ProviderSelectionOption;
  readonly loading: boolean;
  readonly saving: boolean;
  readonly connected: boolean;
  readonly refreshing: boolean;
};
export function CalendarModelCatalog({
  data,
  section,
  refresh,
  choose,
}: {
  readonly data: Data;
  readonly section: CalendarModelSettingsPanelProps['featureSection'];
  readonly refresh: () => Promise<void>;
  readonly choose: (option: ProviderSelectionOption) => void;
}) {
  const {
    options,
    all,
    chatGPTSetup,
    apiKeyCatalog,
    loading,
    saving,
    displayedApiOptions,
    savedReadOnly,
    savedOption,
    pending,
    saved,
    connected,
    apiOptions,
    allowsOpenAiChoice,
    refreshing,
  } = data;
  const chooseCurrent = (option: ProviderSelectionOption) => {
    if (allowsOpenAiChoice(option)) choose(option);
  };
  return (
    <>
      {section ? (
        <FeatureLanguageModelPicker
          testID="calendar-feature-model"
          feature="calendar"
          options={all}
          cached={
            savedReadOnly
              ? [...displayedApiOptions, savedReadOnly]
              : displayedApiOptions
          }
          saved={saved}
          pending={pending}
          disabled={loading || saving || section.disabled}
          allows={option =>
            allowsOpenAiChoice(option) &&
            (isCatalogDecisionsModel(option.provider.id, option.modelId)
              ? catalogCalendarOptionCurrent(option)
              : apiKeyCatalog?.states?.[option.provider.id]?.status !==
                'disconnected') &&
            resolveProviderSelection(
              { providerId: option.provider.id, modelId: option.modelId },
              all,
              requirements,
            ).ok
          }
          onChoose={chooseCurrent}
          active={section.active}
          onEngage={section.onEngage}
          chatGPTSetup={chatGPTSetup}
          apiKeyCatalog={apiKeyCatalog}
          extraFamily={
            connected
              ? {
                  id: 'calendar-decisions',
                  label: calendarDecisionsProviderLabel,
                }
              : undefined
          }
          extraCatalogAction={
            connected ? (
              <FeatureCatalogRefreshButton
                testID="calendar-model-refresh"
                provider={calendarDecisionsProviderLabel}
                busy={refreshing}
                disabled={saving}
                onRefresh={refresh}
              />
            ) : null
          }
        />
      ) : (
        <LegacyCalendarModelCatalog
          standard={{
            options,
            chatGPTSetup,
            apiKeyCatalog,
            loading,
            saving,
          }}
          rows={{
            connected,
            displayed: displayedApiOptions,
            fresh: apiOptions,
            refresh,
            selected: pending
              ? { providerId: pending.provider.id, modelId: pending.modelId }
              : saved,
          }}
          savedReadOnly={savedReadOnly}
          savedOption={savedOption}
          pending={pending}
          choose={chooseCurrent}
          refreshing={refreshing}
          apiFirst={saved?.providerId === calendarApiProvider}
          preferredProviderId={saved?.providerId}
        />
      )}
    </>
  );
}
