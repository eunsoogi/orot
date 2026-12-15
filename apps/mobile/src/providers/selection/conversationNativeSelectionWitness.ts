import { requiresPlanAccount } from './savedPlanAccount';
import { APPLE_PCC_PROVIDER_ID, APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { chatGPTCredentialMutation } from '../chatGPTConsentIdentity';
import { providerSelectionStore } from './keychainSelectionStore';
import { captureConversationSelectionWitness } from './conversationSelectionWitness';
import type { SelectedAiResolverOptions } from './resolveSelectedAiProvider';

/** Only the native resolution paths with observed credentials can hold a page
 * across tab return. PCC gets only the foreground template witness; its
 * availability is still resolved afresh, and it cannot adopt a warm retry. */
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
      (requiresPlanAccount(id) && !options?.chatGPTServices)
    )
      return selection(id);
    return null;
  };
}
