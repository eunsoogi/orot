import { readSavedChatGPTCatalogModel } from './chatGPTCatalogReceipt';
import { createChatGPTSelectionOptions } from './options';
import type { ProviderSelection, ProviderSelectionStore } from './types';
import { loadSavedApiKeyOption } from '../apiKey/apiKeySelectionOptions';
import { readySelection } from './selectedAiProviderResolution';
import type {
  SelectedAiResolverOptions,
  SelectedAiResolution,
} from './resolveSelectedAiProvider';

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
  const receipt = await readSavedChatGPTCatalogModel(source, selection.modelId);
  if (!receipt?.current()) return { status: 'unavailable' };
  const saved = await store.loadTextModel?.(selection).catch(() => undefined);
  if (!receipt.current()) return { status: 'unavailable' };
  return readySelection(
    selection,
    createChatGPTSelectionOptions(source, [
      {
        ...receipt.model,
        ...(saved?.midTurnSteering && receipt.epoch === saved.epoch
          ? { supportsMidTurnSteering: true }
          : {}),
      },
    ]),
  );
}
