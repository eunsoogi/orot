import { readChatGPTConsentCredential } from '../chatGPTConsentIdentity';
import { apiOptionOwner } from '../apiKey/apiKeySelectionOptions';
import { declaredContextWindow } from './contextWindow';
import type { ProviderSelectionOption, ProviderSelectionStore } from './types';

/** Only a live catalog option for the saved pair may update its metadata.
 * No names, model-list responses, credentials or consent decisions are copied. */
export async function rememberTextModel(
  store: ProviderSelectionStore,
  option: ProviderSelectionOption,
  current: () => boolean,
) {
  if (
    !store.rememberTextModel ||
    option.availability.status !== 'available' ||
    option.privacyBoundary !== 'selected-context-remote'
  )
    return;
  const { provider, modelId } = option;
  const plan = provider.id.startsWith('chatgpt-plan:');
  if (!plan && !option.catalogGroup) return;
  const owner = plan
    ? await readChatGPTConsentCredential()
    : apiOptionOwner(option);
  if (!owner?.isCurrent() || !current()) return;
  await store.rememberTextModel(
    { providerId: provider.id, modelId },
    {
      epoch: owner.epoch,
      ...(!plan ? declaredContextWindow(option.contextWindowTokens) : {}),
      ...(!plan && provider.searchPublicWeb ? { publicSearch: true } : {}),
      ...(plan && provider.capabilities.midTurnSteering
        ? { midTurnSteering: true }
        : {}),
    },
    () => current() && owner.isCurrent(),
  );
}

/** Refresh only a matching stored choice when Settings loads a new list. */
export async function refreshSavedTextModel(
  store: ProviderSelectionStore,
  options: readonly ProviderSelectionOption[],
  current: () => boolean,
) {
  if (!store.rememberTextModel || !options.length) return;
  const selection = await store.load();
  const match =
    selection &&
    options.find(
      option =>
        option.provider.id === selection.providerId &&
        option.modelId === selection.modelId,
    );
  if (match && current()) await rememberTextModel(store, match, current);
}
