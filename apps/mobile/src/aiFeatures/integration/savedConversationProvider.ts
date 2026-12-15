import { readChatGPTConsentCredential } from '../../providers/chatGPTConsentIdentity';
import { createChatGPTSelectionOptions } from '../../providers/selection/options';
import type {
  ProviderSelection,
  ProviderSelectionStore,
} from '../../providers/selection/types';
import { loadSavedApiKeyOption } from '../../providers/apiKey/apiKeySelectionOptions';
import { readySelection } from './selectedAiProviderResolution';
import type {
  SelectedAiResolverOptions,
  SelectedAiResolution,
} from './provider';

/** Resolve the exact saved API model or an account already checked for Plan
 * access. The display cache never selects a model or authorizes a transfer. */
export async function savedConversationProvider(
  selection: ProviderSelection,
  store: ProviderSelectionStore,
  source: string | Parameters<typeof loadSavedApiKeyOption>[0],
  options: SelectedAiResolverOptions,
): Promise<SelectedAiResolution> {
  if (typeof source !== 'string') {
    const option = await (
      options.loadSavedApiKeyOption ?? loadSavedApiKeyOption
    )(source, selection, store);
    return readySelection(selection, option ? [option] : []);
  }
  const saved = await store.loadTextModel?.(selection).catch(() => undefined);
  const owner = saved?.midTurnSteering
    ? await readChatGPTConsentCredential()
    : null;
  return readySelection(
    selection,
    createChatGPTSelectionOptions(source, [
      {
        slug: selection.modelId,
        displayName: 'ChatGPT',
        ...(owner?.isCurrent() && owner.epoch === saved?.epoch
          ? { supportsMidTurnSteering: true }
          : {}),
      },
    ]),
  );
}
