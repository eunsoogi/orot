import type { LanguageModelProvider } from '@orot/model-runtime';
import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import '../../aiFeatures/integration/conversationSessionOptions';
import { forLiveConversation } from '../liveConversation';
import { providerSelectionStore } from '../selection/keychainSelectionStore';

test('choosing another model releases the context of the open conversation', async () => {
  let held = false;
  const provider = {
    generate: async (_: unknown, options?: { conversation?: unknown }) => {
      if (options?.conversation) held = true;
    },
    releaseConversation: () => {
      held = false;
    },
    continuesConversation: (id?: string) => held && id === 'saved:1',
  } as unknown as LanguageModelProvider;
  const live = forLiveConversation(provider, { id: 'saved', version: 1 });
  await live.generate({ messages: [] });
  expect(live.continuesConversation!()).toBe(true);

  await providerSelectionStore.save({
    providerId: 'synthetic-provider',
    modelId: 'synthetic-model',
  });
  expect(held).toBe(false);
  expect(live.continuesConversation!()).toBe(false);
});
