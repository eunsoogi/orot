import { setupPhotoSend } from '../../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { createApiKeyLanguageModelProvider } from '../apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';
import type {
  ApiHttpResponse,
  ApiHttpTransport,
  ApiKeyProviderId,
} from '../apiKeyProviderTypes';
import {
  syntheticAnthropicModel,
  syntheticApiHttp,
  syntheticGeminiCatalogModel,
  syntheticGeminiWithoutPhoto,
} from './syntheticApiHttp';

/** A ready API-key selection whose synthetic catalog model does (or does not)
 * declare image input, sending through a recording synthetic HTTP transport. */
export function photoSelection(
  id: ApiKeyProviderId,
  reply: ApiHttpResponse | 'offline',
  supported = true,
  options: {
    readonly structured?: boolean;
    /** Answers of the requests after the first one. */
    readonly later?: readonly ApiHttpResponse[];
    readonly requestKey?: () => Promise<string>;
    readonly credentialCurrent?: () => boolean;
    /** Stands between the provider and the recording transport, or replaces it. */
    readonly transport?: (recorded: ApiHttpTransport) => ApiHttpTransport;
  } = {},
) {
  const descriptor = apiKeyProviderDescriptor(id)!;
  const catalog = descriptor.wire.parseModels(
    id === 'anthropic-api'
      ? {
          data: [
            syntheticAnthropicModel('synthetic-photo-model', {
              max_tokens: 23_456,
              capabilities: {
                image_input: { supported },
                structured_outputs: { supported: options.structured === true },
              },
            }),
          ],
        }
      : { models: [syntheticGeminiCatalogModel()] },
    id === 'anthropic-api',
  );
  const listed = catalog!.models[0]!;
  const model =
    id === 'gemini-api' && !supported
      ? syntheticGeminiWithoutPhoto(listed)
      : listed;
  const http = syntheticApiHttp(reply, ...(options.later ?? []));
  const provider = createApiKeyLanguageModelProvider({
    descriptor,
    catalogModel: model,
    modelId: model.id,
    modelDisplayName: model.displayName,
    requestKey: options.requestKey ?? (async () => 'synthetic-key'),
    ...(options.credentialCurrent
      ? { credentialCurrent: options.credentialCurrent }
      : {}),
    transport: options.transport?.(http.transport) ?? http.transport,
  });
  const { input } = setupPhotoSend();
  return {
    descriptor,
    http,
    selected: {
      ...input.selected,
      provider,
      modelId: model.id,
      selection: { providerId: id, modelId: model.id },
      recipient: descriptor.recipient,
      option: {
        ...input.selected.option,
        provider,
        modelId: model.id,
        displayName: model.displayName,
        recipient: descriptor.recipient,
      },
    },
  };
}
