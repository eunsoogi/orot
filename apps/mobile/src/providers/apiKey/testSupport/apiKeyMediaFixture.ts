import { setupPhotoSend } from '../../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';
import { createApiKeyLanguageModelProvider } from '../apiKeyLanguageModelProvider';
import type { ApiKeyProviderId, ApiHttpResponse } from '../apiKeyProviderTypes';
import * as httpFixtures from './syntheticApiHttp';

export function apiKeyMediaFixture(
  id: ApiKeyProviderId,
  reply: ApiHttpResponse,
  supported = true,
) {
  const descriptor = apiKeyProviderDescriptor(id)!;
  const catalog = descriptor.wire.parseModels(
    id === 'anthropic-api'
      ? {
          data: [
            httpFixtures.syntheticAnthropicModel('synthetic', {
              capabilities: {
                image_input: { supported },
                server_tools: { web_search: { supported } },
              },
            }),
          ],
        }
      : { models: [httpFixtures.syntheticGeminiCatalogModel()] },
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
