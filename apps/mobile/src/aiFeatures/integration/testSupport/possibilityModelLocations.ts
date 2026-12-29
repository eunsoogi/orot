import type { LanguageModelProvider } from '@orot/model-runtime';
import { createApiKeyLanguageModelProvider } from '../../../providers/apiKey/apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import { apple } from './featureServiceFixtures';
import type { possibilityServiceFixture } from './possibilityServiceFixture';

type Service = Awaited<ReturnType<typeof possibilityServiceFixture>>;
type Select = Parameters<Service['app']>[1];
const anthropic = apiKeyProviderDescriptor('anthropic-api')!;

/** The production identity and limits of a location with a synthetic transport. */
function located(
  { kind, id, displayName, capabilities }: LanguageModelProvider,
  modelId: string,
  recipient: string,
  remote: boolean,
): Select {
  return (f, generate) => {
    const provider: LanguageModelProvider = {
      kind,
      id,
      displayName,
      generate,
      ...(remote
        ? { searchPublicWeb: f.search, reportOutputMaximum: () => 8192 }
        : {}),
      capabilities: {
        ...capabilities,
        streaming: false,
        toolCalling: true,
        contextWindowTokens: undefined,
      },
    };
    return {
      ...f.selected,
      provider,
      modelId,
      recipient,
      remoteProcessing: remote,
      selection: { providerId: provider.id, modelId },
      option: {
        ...apple,
        provider,
        modelId,
        privacyBoundary: remote ? 'selected-context-remote' : 'on-device',
        contextWindowTokens: 131_072,
      },
    } as unknown as typeof f.selected;
  };
}
/** Each selectable kind of model, behind the same synthetic replies. */
export const possibilityModelLocations = {
  'ChatGPT account': undefined,
  'Anthropic API': located(
    createApiKeyLanguageModelProvider({
      descriptor: anthropic,
      modelId: 'claude-synthetic',
      modelDisplayName: 'Synthetic Claude',
      requestKey: async () => null,
    }),
    'claude-synthetic',
    anthropic.recipient,
    true,
  ),
  'on-device': located(apple.provider, apple.modelId, 'on-device', false),
} satisfies Record<string, Select>;
