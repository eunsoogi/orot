import type {
  ProviderSelection,
  ProviderSelectionOption,
} from '../selection/types';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { apiCredentialMutation } from '../../voiceSettings/voiceConsentIdentity';
import { hasMenuResponsesTransport as hasResponsesTransport } from './openAiResponsesMenuAdapter';
import {
  OPENAI_RESPONSES_PROVIDER_ID,
  OPENAI_RESPONSES_RECIPIENT,
  isResponsesCatalogModelId,
} from './openAiResponsesIdentity';
import { createOpenAiResponsesConversationProvider } from './openAiResponsesConversationAdapter';

type Account = { readonly connected: boolean; readonly revision: number };
export const hasConversationResponsesTransport = hasResponsesTransport;

function conversationOption(
  modelId: string,
  account: Account,
): ProviderSelectionOption | undefined {
  const provider = createOpenAiResponsesConversationProvider(
    modelId,
    account.revision,
  );
  if (!provider) return;
  return {
    provider,
    modelId,
    displayName: modelId,
    recipient: OPENAI_RESPONSES_RECIPIENT,
    billingEntity: OPENAI_RESPONSES_RECIPIENT,
    privacyBoundary: 'selected-context-remote',
    availability: { status: 'available' },
  };
}
/** All IDs come from the successful same-account service catalog. OpenAI's
 * model listing does not report endpoint capability; the real Responses
 * adapter reports an unsupported request instead of switching a model. */
export async function loadConversationResponsesOptions(account?: Account) {
  if (!hasConversationResponsesTransport()) return [];
  const owner = apiCredentialMutation.capture();
  if (!owner) return [];
  const active = account ?? (await voiceSettingsStore.accountStatus());
  if (!active.connected || !owner()) return [];
  const ids = await voiceSettingsStore.loadMenuResponsesCatalog(
    active.revision,
  );
  if (!owner() || !voiceSettingsStore.accountRevisionMatches(active.revision))
    return [];
  return ids.flatMap(modelId => {
    const option = conversationOption(modelId, active);
    return option ? [option] : [];
  });
}

/** Generation reopens exactly the saved pair without a new model listing and
 * never takes a ChatGPT Plan or menu-photo route as fallback. */
export async function loadSavedConversationResponsesOption(
  selection: ProviderSelection,
) {
  if (
    selection.providerId !== OPENAI_RESPONSES_PROVIDER_ID ||
    !isResponsesCatalogModelId(selection.modelId) ||
    !hasConversationResponsesTransport()
  )
    return;
  const owner = apiCredentialMutation.capture();
  if (!owner) return;
  const active = await voiceSettingsStore.accountStatus();
  if (!active.connected || !owner()) return;
  return conversationOption(selection.modelId, active);
}
