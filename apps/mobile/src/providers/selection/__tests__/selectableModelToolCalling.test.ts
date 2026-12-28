import type { LanguageModelProvider } from '@orot/model-runtime';
import { maintainedSourceFiles } from '../../../../test-support/maintainedSourceFiles';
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

declare const require: (specifier: string) => unknown;
declare const __dirname: string;
const { readFileSync } = require('node:fs') as {
  readFileSync(path: string, encoding: 'utf8'): string;
};
const { relative, resolve } = require('node:path') as {
  relative(from: string, to: string): string;
  resolve(...paths: string[]): string;
};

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

// Every module that creates a selectable option. A new one must be covered
// above, or be a closed step that offers no tools for any model.
test('no other module creates a selectable model', () => {
  const providers = resolve(__dirname, '../..');
  const creators = maintainedSourceFiles(providers)
    .map(path => ({
      file: relative(providers, path),
      code: readFileSync(path, 'utf8'),
    }))
    .filter(
      ({ file, code }) =>
        !file.includes('testSupport') &&
        /privacyBoundary: '(?:on-device|selected-context-remote)'/u.test(code),
    )
    .map(({ file }) => file);
  expect(creators.sort()).toEqual(
    [
      // Text models, covered above.
      'apiKey/apiKeySelectionOptions.ts',
      'apiKey/savedApiKeySelectionOption.ts',
      'openAiResponses/openAiResponsesConversationOptions.ts',
      'selection/options.ts',
      'selection/privateCloudCompute.ts',
      // Display only: never selectable.
      'selection/unavailablePrivateCloudComputeVoiceOption.ts',
      // Calendar classification and meal photos: closed steps without tools.
      'apiKey/closedDecisions/calendarOption.ts',
      'apiKey/closedDecisions/dietPhotoAdapter.ts',
      'calendarDecisions/calendarDecisionsAdapter.ts',
      'calendarDecisions/mealPhotoDecisionsAdapter.ts',
      'openAiResponses/openAiResponsesMenuAdapter.ts',
    ].sort(),
  );
});
