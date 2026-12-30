import type { LanguageModelProvider } from '@orot/model-runtime';
import { voiceSettingsStore } from '../../../voiceSettings/voiceSettingsStore';
import { apiCredentialMutation } from '../../../voiceSettings/voiceConsentIdentity';
import { createApiKeyLanguageModelProvider } from '../../apiKey/apiKeyLanguageModelProvider';
import { apiKeyProviders } from '../../apiKey/apiKeyProviderRegistry';
import { applePrivateCloudComputeProvider } from '../../apple';
import { createOpenAiResponsesConversationProvider } from '../../openAiResponses/openAiResponsesConversationAdapter';
import {
  createAppleSelectionOption,
  createChatGPTSelectionOptions,
} from '../options';

afterEach(() => jest.restoreAllMocks());

/** Every provider behind a model the user can select for text features. */
function selectableProviders(): Record<
  string,
  LanguageModelProvider | undefined
> {
  jest.spyOn(apiCredentialMutation, 'capture').mockReturnValue(() => true);
  jest
    .spyOn(voiceSettingsStore, 'accountRevisionMatches')
    .mockReturnValue(true);
  return {
    'Apple on the device': createAppleSelectionOption('available').provider,
    'Apple Private Cloud Compute': applePrivateCloudComputeProvider,
    'ChatGPT Plan': createChatGPTSelectionOptions('synthetic-account', [
      { slug: 'gpt-synthetic', displayName: 'Synthetic model' },
    ])[0]?.provider,
    'OpenAI API': createOpenAiResponsesConversationProvider('synthetic', 1),
    ...Object.fromEntries(
      apiKeyProviders.map(descriptor => [
        descriptor.displayName,
        createApiKeyLanguageModelProvider({
          descriptor,
          modelId: 'synthetic',
          modelDisplayName: 'Synthetic model',
          requestKey: async () => null,
        }),
      ]),
    ),
  };
}

test('every model a user can select can call tools', () => {
  // A model that cannot call tools gets no tool at all, so a selectable one
  // would silently lose its reads. Adding one needs a decision first.
  const unable = Object.entries(selectableProviders())
    .filter(([, provider]) => provider?.capabilities.toolCalling !== true)
    .map(([name]) => name);
  expect(unable).toEqual([]);
});
