import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import type { SelectedAiResolution } from '../provider';

export function createDailyReportSelection() {
  const provider = new InMemoryFakeLanguageModelProvider({
    capabilities: { streaming: false },
    response: {
      text: '{"indexes":[0]}',
      toolCalls: [],
      finishReason: 'complete',
    },
  });
  const selection: SelectedAiResolution = {
    status: 'ready',
    provider,
    modelId: 'synthetic',
    recipient: 'test recipient',
    remoteProcessing: false,
    selection: { providerId: provider.id, modelId: 'synthetic' },
    option: {
      provider,
      modelId: 'synthetic',
      displayName: 'synthetic',
      privacyBoundary: 'on-device',
      availability: { status: 'available' },
    },
  };
  return { selection, provider };
}
