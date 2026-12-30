import {
  declaredPositiveReportMaximum,
  providerFailure,
  providerSuccess,
  type LanguageModelProvider,
  type LanguageModelRequest,
  type ProviderResult,
} from '@orot/model-runtime';
import type {
  ApiHttpTransport,
  ApiHttpStreamTransport,
  ApiModelSummary,
  ApiKeyProviderDescriptor,
  SelectedApiDocument,
} from './apiKeyProviderTypes';
import {
  connectionErrorKind,
  fetchApiHttpTransport,
  providerErrorFor,
  inferenceErrorFor,
} from './apiKeyHttp';
import { hasNonTextInput } from './wireJson';
import { bindApiDocument } from './apiKeyDocumentMedia';
import { bindApiPhoto, apiPublicSearch } from './apiKeyMedia';
import { streamApiKeyResponse } from './apiKeyStreamResponse';
import { checkResponseSchemas } from './responseSchemaCheck';
import { selectedModelOutputMaximum } from './selectedModelOutputMaximum';

export interface ApiKeyProviderOptions {
  readonly descriptor: ApiKeyProviderDescriptor;
  readonly modelId: string;
  readonly catalogModel?: ApiModelSummary;
  readonly modelDisplayName: string;
  /** Returns the current key for one request, or `null` after disconnect or change. */
  readonly requestKey: () => Promise<string | null>;
  readonly credentialCurrent?: () => boolean;
  /** Existing selected model metadata read, bound to the credential and dispatch owner. */
  readonly resolveDeclaredOutputMaximum?: (
    signal: AbortSignal | undefined,
    current: () => boolean,
  ) => Promise<ProviderResult<number>>;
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
  // The Messages wire requires a real selected-model maximum even for an
  // ordinary answer. Resolve it from the same credential-bound catalog, not
  // an app default. A caller's explicit control remains an explicit request.
  const prepareRequest = async (
    request: LanguageModelRequest,
    signal: AbortSignal | undefined,
    current: () => boolean,
  ): Promise<ProviderResult<LanguageModelRequest>> => {
    if (request.maxOutputTokens !== undefined) return providerSuccess(request);
    const maximum = await selectedModelOutputMaximum(options, signal, current);
    if (!maximum.ok) return maximum;
    return providerSuccess(
      maximum.value === undefined
        ? request
        : { ...request, maxOutputTokens: maximum.value },
    );
  };
  // A document exists only on the provider bound to one file question; the
  // ordinary operations are built without one and cannot reach it.
  const operations = (
    document?: SelectedApiDocument,
  ): Pick<LanguageModelProvider, 'generate' | 'stream'> => ({
    // The registry controls rollout independently of wire support. A disabled
    // descriptor must not expose a stream to callers probing by method presence.
    ...(descriptor.capabilities.streaming && descriptor.wire.stream
      ? {
          stream: streamApiKeyResponse(
            { ...options, prepareRequest },
            descriptor.wire.stream,
            document,
          ),
        }
      : {}),
    async generate(request, execution) {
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
      const current = () =>
        !execution?.signal?.aborted && options.credentialCurrent?.() !== false;
      let response;
      try {
        const prepared = await prepareRequest(
          request,
          execution?.signal,
          current,
        );
        if (!current()) return fail('cancelled');
        if (!prepared.ok) return prepared;
        const pending = transport(
          descriptor.wire.generateRequest(
            apiKey,
            modelId,
            prepared.value,
            document,
          ),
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
        return providerFailure(
          inferenceErrorFor(
            descriptor.wire,
            response.status,
            response.json,
            descriptor.displayName,
          ),
        );
      execution?.onResponseStarted?.();
      return checkResponseSchemas(
        descriptor.wire.parseGenerate(response.json, request),
        request,
      );
    },
  });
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
    ...operations(),
  };
  if (model?.directPhoto && descriptor.wire.photoRequest)
    bindApiPhoto(provider, options, descriptor.wire.photoRequest);
  if (model?.directPhoto && descriptor.wire.inlineDocuments)
    bindApiDocument(
      provider,
      { model: modelId, recipient: descriptor.recipient },
      operations,
    );
  return provider;
}
