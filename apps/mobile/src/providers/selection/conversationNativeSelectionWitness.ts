import { requiresPlanAccount } from './savedPlanAccount';
import { APPLE_PCC_PROVIDER_ID, APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { chatGPTCredentialMutation } from '../chatGPTConsentIdentity';
import { providerSelectionStore } from './keychainSelectionStore';
import { captureConversationSelectionWitness } from './conversationSelectionWitness';
import type { SelectedAiResolverOptions } from './resolveSelectedAiProvider';
import type { ProviderSelectionOption } from './types';
import { apiKeyProviderDescriptor } from '../apiKey/apiKeyProviderRegistry';
import { apiOptionOwner } from '../apiKey/apiKeySelectionOptions';
import { isConversationResponsesOptionCurrent } from '../openAiResponses/openAiResponsesCatalogPolicy';
import { OPENAI_RESPONSES_PROVIDER_ID } from '../openAiResponses/openAiResponsesIdentity';

const usesApiKey = (id: string) =>
  id === OPENAI_RESPONSES_PROVIDER_ID ||
  apiKeyProviderDescriptor(id) !== undefined;

/** The saved choice cannot see a replaced or removed key, so the key that
 * resolved this option must still be the one in use. */
export function selectedApiKeyCurrent(option: ProviderSelectionOption) {
  if (!usesApiKey(option.provider.id)) return true;
  return option.provider.id === OPENAI_RESPONSES_PROVIDER_ID
    ? isConversationResponsesOptionCurrent(option)
    : apiOptionOwner(option)?.isCurrent() === true;
}

/** Only the native resolution paths with observed credentials can hold a page
 * across tab return. Every other selectable model gets only the foreground
 * template witness: it is still resolved afresh and cannot adopt a warm retry.
 * This witness follows the saved choice, not an API key; its holder must also
 * check `selectedApiKeyCurrent` for the option it resolved. */
export function captureNativeConversationSelectionWitness(
  options?: SelectedAiResolverOptions,
) {
  if (options?.selectionStore) return undefined;
  const selection = captureConversationSelectionWitness(
    { capture: () => providerSelectionStore.liveWitness() },
    chatGPTCredentialMutation,
  );
  return (id: string, purpose?: 'template') => {
    if (
      (id === APPLE_PROVIDER_ID && !options?.loadAppleOption) ||
      (purpose === 'template' &&
        id === APPLE_PCC_PROVIDER_ID &&
        !options?.loadPccOption) ||
      (requiresPlanAccount(id) && !options?.chatGPTServices) ||
      (purpose === 'template' && usesApiKey(id) && !options?.loadApiKeyOptions)
    )
      return selection(id);
    return null;
  };
}
