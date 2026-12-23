import type { endlessToolCaller } from '../../../conversationTools/testSupport/endlessToolCalls';
import { appleFoundationModelsProvider } from '../../../providers/apple';
import { onDeviceContextWindow } from '../../../providers/testSupport/selectedTextProvider';
import { apple } from './featureServiceFixtures';
import { publicEvidenceFixture } from './publicWebEvidenceTestSupport';

/** The app's own on-device provider, or a synthetic cloud provider. */
export function selectEndlessModel(
  where: 'on-device' | 'cloud',
  model: ReturnType<typeof endlessToolCaller>,
) {
  const { selected, consent } = publicEvidenceFixture();
  if (where === 'cloud') {
    const provider = {
      ...selected.provider,
      generate: model.generate,
      stream: model.stream,
    };
    const { modelId } = selected;
    const window = { contextWindowTokens: 64_000 };
    const option = { ...selected.option, ...window, modelId };
    return {
      consent,
      selected: { ...selected, provider, option: { ...option, provider } },
    };
  }
  const { provider, modelId } = {
    ...apple,
    provider: appleFoundationModelsProvider,
  };
  jest
    .spyOn(provider, 'generate')
    .mockImplementation(request => model.generate(request));
  jest
    .spyOn(provider, 'stream')
    .mockImplementation(request => model.stream(request));
  return {
    consent,
    selected: {
      ...selected,
      provider,
      modelId,
      option: { ...apple, ...onDeviceContextWindow },
      selection: { providerId: provider.id, modelId },
      recipient: 'on-device',
      remoteProcessing: false,
      onDeviceSelectionWitness: {
        isCurrent: () => true,
        subscribe: () => () => {},
      },
    },
  };
}
