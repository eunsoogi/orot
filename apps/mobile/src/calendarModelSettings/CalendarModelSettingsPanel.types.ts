import type {
  ChatGPTAccountSetup,
  ProviderSelectionOption,
} from '../providers/selection/types';
import type { ApiKeyCatalogControls } from '../providers/apiKey/useApiKeySelectionOptions';

/** Presentation inputs remain independent from the context-owned storage services. */
export type CalendarModelSettingsPanelProps = {
  readonly featureSection?: import('../providers/selection/FeatureSectionState').FeatureSectionState;
  readonly options: readonly ProviderSelectionOption[];
  readonly chatGPTSetup?: ChatGPTAccountSetup;
  readonly apiKeyCatalog?: ApiKeyCatalogControls;
  readonly onStateChange?: (
    state: { hasPendingSelection: boolean; isSavingSelection: boolean },
    inputChanged?: boolean,
  ) => void;
  readonly onBusyChange: (busy: boolean) => void;
};
