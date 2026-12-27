import type {
  LanguageModelProvider,
  ProviderErrorCode,
} from '@orot/model-runtime';
import type { loadReportApiKeyOption } from '../apiKey/reportApiKeySelection';
import type { loadApiKeyCatalogOptions } from '../apiKey/apiKeySelectionOptions';
import type { loadAppleSelectionOption } from './options';
import type { loadPrivateCloudComputeOption } from './privateCloudCompute';
import type { ChatGPTSelectionServices } from './chatGPTServices';
import type {
  ProviderSelection,
  ProviderSelectionOption,
  ProviderSelectionStore,
} from './types';
import type { ReportModelSelection } from './resolveSavedApiReport';

export interface OnDeviceSelectionWitness {
  isCurrent(): boolean;
  subscribe(listener: () => void): () => void;
}

export type SavedPlatformChoice = 'on-device' | 'pcc';

/** UI-only observations never grant selection, provider capability, or dispatch. */
export interface ConversationModelDisplayObserver {
  readonly platformRefreshOnly?: SavedPlatformChoice;
  selection(witness: OnDeviceSelectionWitness | null): void;
  savedPlatformName(name: string, platform: SavedPlatformChoice): void;
  savedChatGPTName?(name: string, credential: OnDeviceSelectionWitness): void;
}

export type ResolveConversationModelDisplay = (
  observer?: ConversationModelDisplayObserver,
  report?: ReportModelSelection,
) => Promise<SelectedAiResolution>;

export type SelectedAiResolution =
  | {
      readonly status: 'ready';
      /** Preserve the exact saved choice and validated privacy boundary for the route. */
      readonly selection: ProviderSelection;
      readonly option: ProviderSelectionOption;
      readonly provider: LanguageModelProvider;
      readonly modelId: string;
      readonly recipient: string;
      readonly remoteProcessing: boolean;
      readonly onDeviceSelectionWitness?: OnDeviceSelectionWitness;
    }
  | { readonly status: 'selection-required' }
  | {
      readonly status: 'unavailable';
      /** 'apple-model-not-ready' refuses one request whose window size is still
       * unread. It says nothing about the next request. */
      readonly reason?: 'transient-catalog' | 'apple-model-not-ready';
      readonly platformMessage?: string;
      readonly providerErrorCode?: ProviderErrorCode;
    };

export interface SelectedAiResolverOptions {
  /** For callers that only show the choice, size nothing from its window, or wait
   * for the size themselves. Others never receive a choice without a size. */
  readonly allowPendingContext?: true;
  readonly selectionStore?: ProviderSelectionStore;
  readonly chatGPTServices?: ChatGPTSelectionServices;
  readonly loadAppleOption?: typeof loadAppleSelectionOption;
  readonly loadPccOption?: typeof loadPrivateCloudComputeOption;
  readonly loadSavedApiKeyOption?: typeof import('../apiKey/apiKeySelectionOptions').loadSavedApiKeyOption;
  readonly loadApiKeyOptions?: typeof loadApiKeyCatalogOptions;
  readonly loadReportApiKeyOption?: typeof loadReportApiKeyOption;
}
