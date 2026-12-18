import type { ModelCatalogPurpose } from '../modelCatalogLifecycle';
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
import {
  attestConversationResponsesOption,
  hasConversationResponsesEvidence,
} from './openAiResponsesCatalogPolicy';
import { createOpenAiResponsesConversationProvider } from './openAiResponsesConversationAdapter';

type Account = { readonly connected: boolean; readonly revision: number };
export const hasConversationResponsesTransport = hasResponsesTransport;

function conversationOption(
  modelId: string,
  account: Account,
  isCurrent: () => boolean,
  purpose: ModelCatalogPurpose,
  shutdownDate: string | undefined,
): ProviderSelectionOption | undefined {
  const eligible = () =>
    isCurrent() &&
    hasConversationResponsesEvidence(modelId, purpose, shutdownDate);
  if (!eligible()) return;
  const provider = createOpenAiResponsesConversationProvider(
    modelId,
    account.revision,
    undefined,
    eligible,
  );
  if (!provider) return;
  return attestConversationResponsesOption(
    {
      provider,
      modelId,
      displayName: modelId,
      recipient: OPENAI_RESPONSES_RECIPIENT,
      billingEntity: OPENAI_RESPONSES_RECIPIENT,
      privacyBoundary: 'selected-context-remote',
      availability: { status: 'available' },
    },
    eligible,
  );
}
/** Account refresh is the only source of candidate IDs for either load or
 * save. Public endpoint facts only narrow that same-account list. */
async function readConversationCatalog(account?: Account) {
  if (!hasConversationResponsesTransport()) return;
  const owner = apiCredentialMutation.capture();
  if (!owner) return;
  const active = account ?? (await voiceSettingsStore.accountStatus());
  if (!active.connected || !owner()) return;
  const catalog = await voiceSettingsStore.loadMenuResponsesCatalogProof(
    active.revision,
  );
  if (
    !catalog ||
    !owner() ||
    !voiceSettingsStore.accountRevisionMatches(active.revision)
  )
    return;
  return {
    active,
    catalog,
    current: (id: string) => owner() && catalog.isCurrent(id),
  };
}

export async function loadConversationResponsesOptions(account?: Account) {
  const proof = await readConversationCatalog(account);
  if (!proof) return [];
  return proof.catalog.ids.flatMap(modelId => {
    const option = conversationOption(
      modelId,
      proof.active,
      () => proof.current(modelId),
      'adoption',
      proof.catalog.shutdownDate?.(modelId),
    );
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
    !isResponsesCatalogModelId(selection.modelId)
  )
    return;
  const proof = await readConversationCatalog();
  if (!proof) return;
  const id = selection.modelId;
  return conversationOption(
    id,
    proof.active,
    () => proof.current(id),
    'saved',
    proof.catalog.shutdownDate?.(id),
  );
}
