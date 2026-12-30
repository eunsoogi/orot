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
import {
  resolveSavedApiReport,
  type ReportModelSelection,
} from './resolveSavedApiReport';
import {
  createAppleSelectionOption,
  createChatGPTSelectionOptions,
  loadAppleSelectionOption,
  loadSizedAppleOption,
} from './options';
import type { ProviderSelection } from './types';
import { nativeChatGPTSelectionServices } from './chatGPTServices';
import { providerSelectionStore } from './keychainSelectionStore';
import { apiKeyProviderDescriptor } from '../apiKey/apiKeyProviderRegistry';
import { loadApiKeyCatalogOptions } from '../apiKey/apiKeySelectionOptions';
import { supportsReportModelLookup } from '../apiKey/reportApiKeySelection';

import type {
  ConversationModelDisplayObserver,
  SelectedAiResolution,
  SelectedAiResolverOptions,
} from './selectedAiResolverTypes';
export type {
  ConversationModelDisplayObserver,
  OnDeviceSelectionWitness,
  ResolveConversationModelDisplay,
  SavedPlatformChoice,
  SelectedAiResolution,
  SelectedAiResolverOptions,
} from './selectedAiResolverTypes';

/** Resolves only the saved provider/model pair; catalog or account failure never selects a substitute. */
export async function resolveSelectedAiProvider(
  options: SelectedAiResolverOptions = {},
  display?: ConversationModelDisplayObserver,
  purpose?: 'conversation-text' | ReportModelSelection,
): Promise<SelectedAiResolution> {
  const selectionStore = options.selectionStore ?? providerSelectionStore;
  const textPurpose =
    purpose === 'conversation-text' ||
    (typeof purpose === 'object' &&
      purpose.basePurpose === 'conversation-text');
  const nativeStoreWitness =
    selectionStore === providerSelectionStore
      ? providerSelectionStore.liveWitness()
      : null;
  // A supplied store is not the implicit native selection entry, even when
  // it is the same object. Its witness may fence metadata, not issue native authority.
  const selectionWitness = options.selectionStore ? null : nativeStoreWitness;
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
  const credentialWitness = chatGPTCredentialMutation.capture();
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
      if (typeof purpose === 'object' && supportsReportModelLookup(api.id)) {
        // Home report shortcuts need a genuine retained conversation lease.
        // A healthy existing text selection remains untouched. Only its
        // selected model metadata may be recovered if the inventory is cold.
        if (
          purpose.kind === 'report-lease' ||
          purpose.kind === 'conversation-output'
        ) {
          const existing = await savedText(
            selection,
            selectionStore,
            api,
            options,
          );
          if (
            purpose.kind === 'report-lease'
              ? existing.status !== 'unavailable'
              : existing.status === 'ready' &&
                existing.provider.reportOutputMaximum?.(selection.modelId) !=
                  null
          )
            return existing;
        }
        return await resolveSavedApiReport(
          api,
          selection,
          selectionStore,
          options,
          purpose,
          nativeStoreWitness,
        );
      }
      if (textPurpose)
        return await savedText(selection, selectionStore, api, options);
      const loaded = await (
        options.loadApiKeyOptions ?? loadApiKeyCatalogOptions
      )(api, { lifecyclePurpose: 'saved' });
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
      const load = options.loadAppleOption ?? loadAppleSelectionOption;
      const mayBePending = Boolean(display) || options.allowPendingContext;
      const option = await (mayBePending ? load() : loadSizedAppleOption(load));
      const ready = readySelection(selection, [option], Boolean(display));
      if (
        ready.status === 'ready' &&
        !mayBePending &&
        option.nativeContextProbePending
      )
        return { status: 'unavailable', reason: 'apple-model-not-ready' };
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
    const currentPlan = () =>
      credentialWitness?.() === true && (selectionWitness?.() ?? true);
    if (!currentPlan()) return { status: 'unavailable' };
    const accounts = await chatGPTServices.listAccounts();
    if (!currentPlan()) return { status: 'unavailable' };
    const account = accounts.find(
      candidate => candidate.issuedClientID === accountId,
    );
    if (!account || account.requiresSignIn || !account.hasDirectPlanAccess) {
      return { status: 'unavailable' };
    }

    if (textPurpose || display) {
      if (display?.savedChatGPTName && selectionWitness && credentialWitness)
        publishSavedChatGPTNames({
          selection,
          selectionCurrent: selectionWitness,
          credentialCurrent: credentialWitness,
          publish: display.savedChatGPTName,
        });
      // A held eligibility receipt cannot hold the independent cosmetic label.
      const ready = await savedText(
        selection,
        selectionStore,
        accountId,
        options,
      );
      return currentPlan() ? ready : { status: 'unavailable' };
    }
    // Effectful non-text feature selection retains its existing, separate live route.
    const models = await chatGPTServices.listModels(accountId);
    if (!currentPlan() || !models.ok) return { status: 'unavailable' };
    const choices = createChatGPTSelectionOptions(accountId, models.value);
    return readySelection(selection, choices);
  } catch {
    return { status: 'unavailable' };
  }
}
