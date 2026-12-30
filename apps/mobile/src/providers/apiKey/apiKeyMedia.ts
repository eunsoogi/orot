import {
  bindImageInputPort,
  captureDirectPhotoGroup,
  providerFailure,
  readTerminalGenerationLimit,
  type ImageInputFailure,
  type ImageInputPort,
  type LanguageModelProvider,
  type ProviderError,
  type PublicWebSearch,
} from '@orot/model-runtime';
import { isControlledPublicWebQuery } from '../../agent/execution/publicWebQuery';
import {
  connectionErrorKind,
  fetchApiHttpTransport,
  providerErrorFor,
  inferenceErrorFor,
  contextRefusalError,
} from './apiKeyHttp';
import { selectedModelOutputMaximum } from './selectedModelOutputMaximum';
import type { ApiKeyProviderOptions } from './apiKeyLanguageModelProvider';
import type { ApiKeyWireFormat } from './apiKeyProviderTypes';

type PhotoPort = {
  readonly model: string;
  readonly port: ImageInputPort;
  readonly recipient: string;
};
const ports = new WeakMap<LanguageModelProvider, PhotoPort>();

/** A copied provider cannot inherit the original instance's approval-only port. */
export function apiPhotoPort(provider: LanguageModelProvider) {
  return ports.get(provider);
}

export function bindApiPhoto(
  provider: LanguageModelProvider,
  options: ApiKeyProviderOptions,
  build: NonNullable<ApiKeyWireFormat['photoRequest']>,
) {
  const {
    descriptor,
    modelId,
    requestKey,
    transport = fetchApiHttpTransport,
  } = options;
  const structuredOutput =
    options.catalogModel?.id === modelId &&
    options.catalogModel.structuredPhoto === true &&
    descriptor.capabilities.structuredOutput === true;
  const send: ImageInputPort['send'] = async ({
    jpegBase64s,
    text,
    responseFormat,
    signal,
    isCurrent,
    beforeNativeStart,
    onFailure,
  }) => {
    const photos = captureDirectPhotoGroup(jpegBase64s);
    const current = () =>
      !signal.aborted && isCurrent() && options.credentialCurrent?.() !== false;
    const report = (error: ImageInputFailure) => {
      if (!current()) return;
      try {
        onFailure?.(error);
      } catch {
        /* Failure observation must not alter return handling. */
      }
    };
    if (!photos || text.length > 4000 || !current()) return null;
    if (responseFormat && !structuredOutput) {
      report({
        code: 'unsupported_capability',
        message: 'Structured photo output is unavailable.',
        retryable: false,
      });
      return null;
    }
    try {
      const key = await requestKey();
      if (!key) {
        report({
          code: 'credential_unavailable',
          message: `${descriptor.displayName} is not connected.`,
          retryable: false,
        });
        return null;
      }
      if (!current()) return null;
      const maximum = await selectedModelOutputMaximum(
        options,
        signal,
        current,
      );
      if (!current()) return null;
      if (!maximum.ok) {
        report(maximum.error);
        return null;
      }
      const request = build(
        key,
        modelId,
        text,
        photos,
        responseFormat,
        maximum.value,
      );
      if (!current() || beforeNativeStart?.() === false || !current())
        return null;
      const response = await transport(request, signal);
      if (!current()) return null;
      const reject = (error: ProviderError) => {
        report({ ...error, answered: true });
        return null;
      };
      if (response.status < 200 || response.status >= 300)
        return reject(
          inferenceErrorFor(
            descriptor.wire,
            response.status,
            response.json,
            descriptor.displayName,
          ),
        );
      const result = descriptor.wire.parseGenerate(response.json, {
        messages: [],
      });
      if (!result.ok) return reject(result.error);
      const terminal = readTerminalGenerationLimit(result.value);
      if (terminal === 'context_window') return reject(contextRefusalError());
      if (
        terminal === 'generation_length' ||
        result.value.finishReason === 'length_limit'
      )
        return reject({
          code: 'output_length_limit',
          retryable: false,
          message: 'The selected model ended its output early.',
        });
      const reply =
        result.value.finishReason === 'complete' &&
        !result.value.toolCalls.length
          ? result.value.text.trim()
          : '';
      return (
        reply || reject(providerErrorFor('malformed', descriptor.displayName))
      );
    } catch (error) {
      report(
        providerErrorFor(connectionErrorKind(error), descriptor.displayName),
      );
      return null;
    }
  };
  const port = bindImageInputPort(provider, {
    model: modelId,
    destination: 'remote',
    ...(structuredOutput ? { structuredOutput: true as const } : {}),
    send,
  });
  ports.set(
    provider,
    Object.freeze({ model: modelId, recipient: descriptor.recipient, port }),
  );
}

/** Caller owns consent. Recheck the closed topic vocabulary before looking up
 * the key, and never pass a generic model request to the search builder. */
export function apiPublicSearch(
  options: ApiKeyProviderOptions,
  wire: NonNullable<ApiKeyWireFormat['search']>,
): PublicWebSearch {
  const {
    descriptor,
    modelId,
    requestKey,
    transport = fetchApiHttpTransport,
  } = options;
  const fail = (kind: Parameters<typeof providerErrorFor>[0]) =>
    providerFailure(providerErrorFor(kind, descriptor.displayName));
  return async ({ query }, { signal } = {}) => {
    if (!isControlledPublicWebQuery(query)) return fail('invalid-request');
    // A credential replacement retires both a pending key lookup and its result,
    // even when the public query itself contains no private record text.
    const current = () =>
      !signal?.aborted && options.credentialCurrent?.() !== false;
    try {
      if (!current()) return fail('cancelled');
      const key = await requestKey();
      if (!current()) return fail('cancelled');
      if (!key) return fail('invalid-key');
      const maximum = await selectedModelOutputMaximum(
        options,
        signal,
        current,
      );
      if (!current()) return fail('cancelled');
      if (!maximum.ok) return maximum;
      const response = await transport(
        wire.request(key, modelId, query, maximum.value),
        signal,
      );
      if (!current()) return fail('cancelled');
      if (response.status < 200 || response.status >= 300) {
        const kind = descriptor.wire.classifyFailure(
          response.status,
          response.json,
        );
        // Claude turns org-admin-disabled web search into an HTTP 400 invalid_request_error;
        // preserve explicit errors such as workspace-required or API_KEY_INVALID.
        if (response.status === 400 && kind === 'invalid-request')
          return providerFailure({
            code: 'unsupported_capability',
            retryable: false,
            message: 'Web search is unavailable for this key.',
          });
        return providerFailure(
          inferenceErrorFor(
            descriptor.wire,
            response.status,
            response.json,
            descriptor.displayName,
          ),
        );
      }
      return wire.parse(response.json);
    } catch (error) {
      return fail(!current() ? 'cancelled' : connectionErrorKind(error));
    }
  };
}
