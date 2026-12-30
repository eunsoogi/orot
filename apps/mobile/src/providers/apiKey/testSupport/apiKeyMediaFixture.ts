import { setupPhotoSend } from '../../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';
import { createApiKeyLanguageModelProvider } from '../apiKeyLanguageModelProvider';
import type { ApiKeyProviderId, ApiHttpResponse } from '../apiKeyProviderTypes';
import * as httpFixtures from './syntheticApiHttp';

export function apiKeyMediaFixture(
  id: ApiKeyProviderId,
  reply: ApiHttpResponse,
  supported = true,
  declaredMaximum: number | null = 23_456,
) {
  const descriptor = apiKeyProviderDescriptor(id)!;
  const catalog = descriptor.wire.parseModels(
    id === 'anthropic-api'
      ? {
          data: [
            httpFixtures.syntheticAnthropicModel('synthetic', {
              ...(declaredMaximum !== null && { max_tokens: declaredMaximum }),
              capabilities: {
                image_input: { supported },
                server_tools: { web_search: { supported } },
              },
            }),
          ],
        }
      : { models: [httpFixtures.syntheticGeminiCatalogModel()] },
    id === 'anthropic-api',
  );
  const listed = catalog!.models[0]!;
  const model =
    id === 'gemini-api' && !supported
      ? httpFixtures.syntheticGeminiWithoutPhoto(listed)
      : listed;
  const http = httpFixtures.syntheticApiHttp(reply);
  const requestKey = jest.fn(async () => 'synthetic-key');
  const provider = createApiKeyLanguageModelProvider({
    descriptor,
    catalogModel: model,
    modelId: model.id,
    modelDisplayName: model.displayName,
    requestKey,
    credentialCurrent: () => true,
    transport: http.transport,
  });
  const { input } = setupPhotoSend();
  const selected = {
    ...input.selected,
    provider,
    modelId: model.id,
    selection: { providerId: id, modelId: model.id },
    recipient: descriptor.recipient,
    option: {
      ...input.selected.option,
      recipient: descriptor.recipient,
      provider,
      modelId: model.id,
    },
  };
  return {
    provider,
    requestKey,
    http,
    input: { ...input, selected, prompt: 'caption' },
  };
}
