import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import type { SelectedAiResolution } from '../../aiFeatures/integration/provider';
import {
  isMenuResponsesOption,
  isMenuResponsesOptionCurrent,
  loadMenuResponsesOptions,
} from '../openAiResponses/openAiResponsesMenuAdapter';
import {
  OPENAI_RESPONSES_PROVIDER_ID,
  OPENAI_RESPONSES_RECIPIENT,
} from '../openAiResponses/openAiResponsesIdentity';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from './options';
import type { ProviderSelection, ProviderSelectionOption } from './types';

/** Only the exact historic device-local pair may bridge an absent Diet key. */
export function isLegacyLocalClassificationOption(
  saved: ProviderSelection | null,
): saved is ProviderSelection {
  return (
    saved?.providerId === APPLE_PROVIDER_ID &&
    saved.modelId === APPLE_FOUNDATION_MODEL_SELECTION_ID
  );
}

/** A generic or inherited option cannot impersonate the menu-owned image port. */
export function allowsMenuPhotoSelection(option: ProviderSelectionOption) {
  return (
    option.provider.id !== OPENAI_RESPONSES_PROVIDER_ID ||
    isMenuResponsesOption(option)
  );
}

export async function resolveScopedMenuPhotoSelection(
  saved: ProviderSelection,
  explicit: boolean,
  current: () => boolean,
): Promise<SelectedAiResolution | undefined> {
  if (saved.providerId !== OPENAI_RESPONSES_PROVIDER_ID) return;
  if (!explicit || !current()) return { status: 'unavailable' };
  const options = await loadMenuResponsesOptions(undefined, 'saved');
  const option = options.find(item => item.modelId === saved.modelId);
  if (!option || !isMenuResponsesOptionCurrent(option) || !current())
    return { status: 'unavailable' };
  return {
    status: 'ready',
    selection: saved,
    option,
    provider: option.provider,
    modelId: option.modelId,
    recipient: OPENAI_RESPONSES_RECIPIENT,
    remoteProcessing: true,
  };
}
