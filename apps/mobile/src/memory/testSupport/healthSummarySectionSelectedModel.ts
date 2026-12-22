import {
  requireSelectedAi,
  resolveSelectedAiProvider,
} from '../../aiFeatures/integration/provider';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import type { ProviderSelectionOption } from '../../providers/selection/types';

/** The on-device model uses the app's own resolver. The cloud model is a
 * synthetic resolver receipt with the few request controls that a ChatGPT plan
 * model declares, so an unsupported control fails here too. */
export function healthSummarySectionSelectedModel(
  option: ProviderSelectionOption,
  where: 'on-device' | 'cloud',
) {
  const model =
    where === 'cloud'
      ? { providerId: 'chatgpt-plan:synthetic', modelId: 'synthetic-remote' }
      : { providerId: option.provider.id, modelId: option.modelId };
  jest.spyOn(providerSelectionStore, 'load').mockResolvedValue(model);
  return {
    model,
    selectedAi: async () =>
      where === 'cloud'
        ? {
            status: 'ready' as const,
            option: {
              ...option,
              privacyBoundary: 'selected-context-remote' as const,
            },
            provider: {
              ...option.provider,
              id: model.providerId,
              capabilities: {
                ...option.provider.capabilities,
                requestControls: [],
              },
            },
            selection: model,
            modelId: model.modelId,
            recipient: 'Synthetic remote',
            remoteProcessing: true,
          }
        : requireSelectedAi(
            await resolveSelectedAiProvider({
              loadAppleOption: async () => option,
            }),
          ),
  };
}
