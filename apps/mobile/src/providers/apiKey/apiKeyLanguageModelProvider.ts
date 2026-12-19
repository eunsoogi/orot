import {
  declaredPositiveReportMaximum,
  providerFailure,
  type LanguageModelProvider,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import type {
  ApiHttpTransport,
  ApiHttpStreamTransport,
  ApiModelSummary,
  ApiKeyProviderDescriptor,
} from './apiKeyProviderTypes';
import {
  connectionErrorKind,
  fetchApiHttpTransport,
  providerErrorFor,
} from './apiKeyHttp';
import { hasNonTextInput } from './wireJson';
import { bindApiDocument } from './apiKeyDocumentMedia';
import { bindApiPhoto, apiPublicSearch } from './apiKeyMedia';
import { streamApiKeyResponse } from './apiKeyStreamResponse';
import { checkResponseSchemas } from './responseSchemaCheck';

export interface ApiKeyProviderOptions {
  readonly descriptor: ApiKeyProviderDescriptor;
  readonly modelId: string;
  readonly catalogModel?: ApiModelSummary;
  readonly modelDisplayName: string;
  /** Returns the current key for one request, or `null` after disconnect or change. */
  readonly requestKey: () => Promise<string | null>;
  readonly credentialCurrent?: () => boolean;
  readonly transport?: ApiHttpTransport;
  readonly streamTransport?: ApiHttpStreamTransport;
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

  const model =
    options.catalogModel?.id === modelId ? options.catalogModel : undefined;
  const { reportOutputMaximum } = declaredPositiveReportMaximum(
    model?.reportOutputMaximum,
  );
  const provider: LanguageModelProvider = {
    kind: 'language-model',
    ...(model?.publicSearch && descriptor.wire.search
      ? { searchPublicWeb: apiPublicSearch(options, descriptor.wire.search) }
      : {}),
    id: descriptor.id,
    displayName: `${options.modelDisplayName} (${descriptor.displayName})`,
    capabilities: descriptor.capabilities,
    ...(descriptor.capabilities.providerDefaultReportOutput ===
    'declared-maximum'
      ? {
          reportOutputMaximum: (selectedModelId: string) =>
            selectedModelId === modelId &&
            options.credentialCurrent?.() === true
              ? reportOutputMaximum
              : null,
        }
      : {}),
    // The registry controls rollout independently of wire support. A disabled
    // descriptor must not expose a stream to callers probing by method presence.
    ...(descriptor.capabilities.streaming && descriptor.wire.stream
      ? { stream: streamApiKeyResponse(options, descriptor.wire.stream) }
      : {}),
    async generate(request: LanguageModelRequest, execution) {
      // Images and audio are outside this connection's capabilities and consent text.
      if (hasNonTextInput(request.messages))
        return unsupported(
          `${descriptor.displayName} accepts text input only.`,
        );
      if (execution?.signal?.aborted) return fail('cancelled');
      const apiKey = await options.requestKey();
      if (!apiKey || options.credentialCurrent?.() === false)
        return providerFailure({
          code: 'credential_unavailable',
          message: `${descriptor.displayName} is not connected.`,
          retryable: false,
        });
      if (execution?.signal?.aborted) return fail('cancelled');
      let response;
      try {
        const pending = transport(
          descriptor.wire.generateRequest(apiKey, modelId, request),
          execution?.signal,
        );
        execution?.onTransportDispatch?.();
        response = await pending;
      } catch (error) {
        return fail(connectionErrorKind(error));
      }
      if (execution?.signal?.aborted || options.credentialCurrent?.() === false)
        return fail('cancelled');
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
  if (model?.directPhoto && descriptor.wire.photoRequest)
    bindApiPhoto(provider, options, descriptor.wire.photoRequest);
  if (model?.directPhoto && descriptor.wire.documentRequest)
    bindApiDocument(provider, options, descriptor.wire.documentRequest);
  return provider;
}
