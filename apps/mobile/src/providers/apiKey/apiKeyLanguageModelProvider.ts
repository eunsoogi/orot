import {
  providerFailure,
  type LanguageModelProvider,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import type {
  ApiHttpTransport,
  ApiKeyProviderDescriptor,
} from './apiKeyProviderTypes';
import {
  connectionErrorKind,
  fetchApiHttpTransport,
  providerErrorFor,
} from './apiKeyHttp';
import { hasNonTextInput } from './wireJson';
import { checkResponseSchemas } from './responseSchemaCheck';

export interface ApiKeyProviderOptions {
  readonly descriptor: ApiKeyProviderDescriptor;
  readonly modelId: string;
  readonly modelDisplayName: string;
  /** Returns the current key for one request, or `null` after disconnect or change. */
  readonly requestKey: () => Promise<string | null>;
  readonly transport?: ApiHttpTransport;
}

/** The shared API-key language model. Vendor differences live only in the descriptor's
 * wire format; this function owns credential lookup, capability checks, cancellation and
 * error normalization for every vendor alike. */
export function createApiKeyLanguageModelProvider(
  options: ApiKeyProviderOptions,
): LanguageModelProvider {
  const { descriptor, modelId } = options;
  const transport = options.transport ?? fetchApiHttpTransport;
  const fail = (kind: Parameters<typeof providerErrorFor>[0]) =>
    providerFailure(providerErrorFor(kind, descriptor.displayName));
  const unsupported = (message: string) =>
    providerFailure({ code: 'unsupported_input', message, retryable: false });

  return {
    kind: 'language-model',
    id: descriptor.id,
    displayName: `${options.modelDisplayName} (${descriptor.displayName})`,
    capabilities: descriptor.capabilities,
    async generate(request: LanguageModelRequest, execution) {
      // Images and audio are outside this connection's capabilities and consent text.
      if (hasNonTextInput(request.messages))
        return unsupported(
          `${descriptor.displayName} accepts text input only.`,
        );
      if (execution?.signal?.aborted) return fail('cancelled');
      const apiKey = await options.requestKey();
      if (!apiKey)
        return providerFailure({
          code: 'credential_unavailable',
          message: `${descriptor.displayName} is not connected.`,
          retryable: false,
        });
      if (execution?.signal?.aborted) return fail('cancelled');
      let response;
      try {
        response = await transport(
          descriptor.wire.generateRequest(apiKey, modelId, request),
          execution?.signal,
        );
      } catch (error) {
        return fail(connectionErrorKind(error));
      }
      if (execution?.signal?.aborted) return fail('cancelled');
      if (response.status < 200 || response.status >= 300)
        return fail(
          descriptor.wire.classifyFailure(response.status, response.json),
        );
      execution?.onResponseStarted?.();
      return checkResponseSchemas(
        descriptor.wire.parseGenerate(response.json, request),
        request,
      );
    },
  };
}
