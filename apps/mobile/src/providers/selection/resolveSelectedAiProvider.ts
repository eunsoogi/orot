import { loadSavedConversationResponsesOption } from '../openAiResponses/openAiResponsesConversationOptions';
import { OPENAI_RESPONSES_PROVIDER_ID } from '../openAiResponses/openAiResponsesIdentity';
import { rememberTextModel } from './savedTextModel';
import { savedConversationProvider as savedText } from './savedConversationProvider';
import { readySelection } from './selectedAiProviderResolution';
import { chatGPTCredentialMutation } from '../chatGPTConsentIdentity';
import { selectedChatGPTAccountId } from './savedPlanAccount';
import { publishSavedChatGPTNames } from './readSavedChatGPTPresentation';
import {
  APPLE_PCC_PROVIDER_ID,
  APPLE_PCC_MODEL_ID,
  APPLE_PCC_DISPLAY_NAME,
  loadPrivateCloudComputeOption,
} from './privateCloudCompute';
import type { LanguageModelProvider } from '@orot/model-runtime';
import {
  createAppleSelectionOption,
  createChatGPTSelectionOptions,
  loadAppleSelectionOption,
} from './options';
import type {
  ProviderSelection,
  ProviderSelectionOption,
  ProviderSelectionStore,
} from './types';
import type { ChatGPTSelectionServices } from './chatGPTServices';
import { nativeChatGPTSelectionServices } from './chatGPTServices';
import { providerSelectionStore } from './keychainSelectionStore';
import { apiKeyProviderDescriptor } from '../apiKey/apiKeyProviderRegistry';
import { loadApiKeyCatalogOptions } from '../apiKey/apiKeySelectionOptions';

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
      readonly reason?: 'transient-catalog';
      readonly platformMessage?: string;
    };

export interface SelectedAiResolverOptions {
  readonly selectionStore?: ProviderSelectionStore;
  readonly chatGPTServices?: ChatGPTSelectionServices;
  readonly loadAppleOption?: typeof loadAppleSelectionOption;
  readonly loadPccOption?: typeof loadPrivateCloudComputeOption;
  readonly loadSavedApiKeyOption?: typeof import('../apiKey/apiKeySelectionOptions').loadSavedApiKeyOption;
  readonly loadApiKeyOptions?: typeof loadApiKeyCatalogOptions;
}

/** Resolves only the saved provider/model pair; catalog or account failure never selects a substitute. */
export async function resolveSelectedAiProvider(
  options: SelectedAiResolverOptions = {},
  display?: ConversationModelDisplayObserver,
  purpose?: 'conversation-text',
): Promise<SelectedAiResolution> {
  const selectionStore = options.selectionStore ?? providerSelectionStore;
  const selectionWitness = options.selectionStore
    ? null
    : providerSelectionStore.liveWitness();
  if (display && !options.selectionStore)
    display.selection(
      selectionWitness && {
        isCurrent: selectionWitness,
        subscribe: listener =>
          providerSelectionStore.subscribeChanges(listener),
      },
    );
  const chatGPTServices =
    options.chatGPTServices ?? nativeChatGPTSelectionServices;
  const credentialWitness = display?.savedChatGPTName
    ? chatGPTCredentialMutation.capture()
    : undefined;
  let selection: ProviderSelection | null;
  try {
    selection = await selectionStore.load();
  } catch {
    return { status: 'unavailable' };
  }
  if (!selection) return { status: 'selection-required' };

  if (display) {
    const saved = createAppleSelectionOption('unavailable');
    const platform =
      selection.providerId === saved.provider.id &&
      selection.modelId === saved.modelId
        ? 'on-device'
        : selection.providerId === APPLE_PCC_PROVIDER_ID &&
            selection.modelId === APPLE_PCC_MODEL_ID
          ? 'pcc'
          : undefined;
    // A foreground presentation refresh may recheck only the same platform route,
    // never a different model or a ChatGPT account/catalog.
    if (display.platformRefreshOnly && platform !== display.platformRefreshOnly)
      return { status: 'unavailable' };
    if (platform && selectionWitness?.())
      display.savedPlatformName(
        platform === 'on-device' ? saved.displayName : APPLE_PCC_DISPLAY_NAME,
        platform,
      );
  }

  if (selection.providerId === APPLE_PCC_PROVIDER_ID) {
    try {
      return readySelection(
        selection,
        [await (options.loadPccOption ?? loadPrivateCloudComputeOption)()],
        Boolean(display),
      );
    } catch {
      return { status: 'unavailable' };
    }
  }

  if (selection.providerId === OPENAI_RESPONSES_PROVIDER_ID) {
    try {
      const option = await loadSavedConversationResponsesOption(selection);
      return readySelection(selection, option ? [option] : []);
    } catch {
      return { status: 'unavailable' };
    }
  }

  const api = apiKeyProviderDescriptor(selection.providerId);
  if (api) {
    try {
      if (purpose === 'conversation-text')
        return await savedText(selection, selectionStore, api, options);
      const loaded = await (
        options.loadApiKeyOptions ?? loadApiKeyCatalogOptions
      )(api);
      const ready = readySelection(selection, loaded.options);
      const current = selectionWitness ?? (() => !!options.selectionStore);
      if (ready.status === 'ready')
        await rememberTextModel(selectionStore, ready.option, current).catch(
          () => undefined,
        );
      return ready;
    } catch {
      return { status: 'unavailable' };
    }
  }

  const accountId = selectedChatGPTAccountId(selection);
  if (!accountId) {
    try {
      const ready = readySelection(
        selection,
        [await (options.loadAppleOption ?? loadAppleSelectionOption)()],
        Boolean(display),
      );
      // This witness is tied to the selection read above and never reissues after a change.
      if (
        ready.status === 'ready' &&
        !ready.remoteProcessing &&
        selectionWitness?.() === true
      )
        return {
          ...ready,
          onDeviceSelectionWitness: {
            isCurrent: selectionWitness,
            subscribe: listener =>
              providerSelectionStore.subscribeChanges(listener),
          },
        };
      return ready;
    } catch {
      return { status: 'unavailable' };
    }
  }

  try {
    const accounts = await chatGPTServices.listAccounts();
    const account = accounts.find(
      candidate => candidate.issuedClientID === accountId,
    );
    if (!account || account.requiresSignIn || !account.hasDirectPlanAccess) {
      return { status: 'unavailable' };
    }

    if (purpose === 'conversation-text')
      return await savedText(selection, selectionStore, accountId, options);
    const displayCurrent = () =>
      !(display?.savedChatGPTName && selectionWitness) ||
      (selectionWitness() && credentialWitness?.() === true);
    if (!displayCurrent()) return { status: 'unavailable' };
    if (display?.savedChatGPTName && selectionWitness && credentialWitness) {
      publishSavedChatGPTNames({
        selection,
        selectionCurrent: selectionWitness,
        credentialCurrent: credentialWitness,
        subscribeCredential: chatGPTCredentialMutation.subscribe,
        publish: display.savedChatGPTName,
      });
    }
    const models = await chatGPTServices.listModels(accountId);
    if (!displayCurrent()) return { status: 'unavailable' };
    if (!models.ok)
      return {
        status: 'unavailable',
        ...(display &&
        models.error.code === 'provider_unavailable' &&
        models.error.retryable
          ? { reason: 'transient-catalog' as const }
          : {}),
      };
    const choices = createChatGPTSelectionOptions(accountId, models.value);
    return readySelection(selection, choices);
  } catch {
    return { status: 'unavailable' };
  }
}
