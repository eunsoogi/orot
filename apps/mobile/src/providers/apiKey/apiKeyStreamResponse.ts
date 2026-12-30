import { readTerminalGenerationLimit } from '@orot/model-runtime';
import {
  providerFailure,
  providerSuccess,
  type LanguageModelProvider,
  type LanguageModelRequest,
  type ProviderResult,
} from '@orot/model-runtime';
import {
  ApiConnectionError,
  ApiContextRefusalError,
  contextRefusalError,
  inferenceErrorFor,
  connectionErrorKind,
  providerErrorFor,
} from './apiKeyHttp';
import type {
  ApiKeyWireFormat,
  ApiHttpStreamTransport,
  ApiKeyStreamWire,
  SelectedApiDocument,
} from './apiKeyProviderTypes';
import { createSseFrameReader, parseStreamJson } from './apiKeySse';
import { nativeApiHttpStreamTransport } from './nativeApiHttpStream';
import { checkResponseSchemas } from './responseSchemaCheck';
import { hasNonTextInput, isRecord, malformed } from './wireJson';

type ApiKeyStreamOptions = {
  readonly descriptor: {
    readonly displayName: string;
    readonly wire: Pick<
      ApiKeyWireFormat,
      'classifyFailure' | 'isContextRefusal'
    >;
  };
  readonly modelId: string;
  readonly requestKey: () => Promise<string | null>;
  readonly credentialCurrent?: () => boolean;
  readonly streamTransport?: ApiHttpStreamTransport;
  readonly prepareRequest?: (
    request: LanguageModelRequest,
    signal: AbortSignal | undefined,
    current: () => boolean,
  ) => Promise<ProviderResult<LanguageModelRequest>>;
};

/** Uses the selected credential epoch and the same failure categories as generate.
 * An interrupted stream never emits a completed response or an executable tool call. */
export function streamApiKeyResponse(
  {
    descriptor,
    modelId,
    requestKey,
    credentialCurrent,
    streamTransport = nativeApiHttpStreamTransport,
    prepareRequest,
  }: ApiKeyStreamOptions,
  wire: ApiKeyStreamWire,
  document?: SelectedApiDocument,
): NonNullable<LanguageModelProvider['stream']> {
  const fail = (kind: Parameters<typeof providerErrorFor>[0]) =>
    providerFailure(providerErrorFor(kind, descriptor.displayName));

  return async function* (request, execution) {
    if (hasNonTextInput(request.messages)) {
      yield providerFailure({
        code: 'unsupported_input',
        message: `${descriptor.displayName} accepts text input only.`,
        retryable: false,
      });
      return;
    }

    const signal = execution?.signal;
    const transportOptions = execution?.onTransportDispatch && {
      onTransportDispatch: execution.onTransportDispatch,
    };
    const current = () => !signal?.aborted && credentialCurrent?.() !== false;
    try {
      if (!current()) throw new ApiConnectionError('cancelled');
      const key = await requestKey();
      if (!current()) throw new ApiConnectionError('cancelled');
      if (!key) {
        yield providerFailure({
          code: 'credential_unavailable',
          message: `${descriptor.displayName} is not connected.`,
          retryable: false,
        });
        return;
      }
      const prepared = prepareRequest
        ? await prepareRequest(request, signal, current)
        : providerSuccess(request);
      if (!current()) throw new ApiConnectionError('cancelled');
      if (!prepared.ok) {
        yield prepared;
        return;
      }
      const readFrame = createSseFrameReader();
      const decoder = wire.createDecoder();
      let started = false;
      // Only signal response start on the first emitted model output event,
      // never on HTTP headers alone, so unanswered streams stay unacknowledged.
      const markStarted = () => {
        if (started) return;
        started = true;
        try {
          execution?.onResponseStarted?.();
        } catch {
          /* Optional observation cannot fail the stream. */
        }
      };
      for await (const packet of streamTransport(
        wire.request(key, modelId, prepared.value, document),
        signal,
        transportOptions,
      )) {
        if (!current()) throw new ApiConnectionError('cancelled');
        if (packet.type === 'failure') throw new ApiConnectionError('network');
        if (packet.type === 'httpError') {
          let body: unknown;
          try {
            body = parseStreamJson(packet.body);
          } catch {
            /* Status alone still classifies the error. */
          }
          yield providerFailure(
            inferenceErrorFor(
              descriptor.wire,
              packet.status,
              body,
              descriptor.displayName,
            ),
          );
          return;
        }
        if (packet.type === 'lines') {
          for (const line of packet.lines) {
            const frame = readFrame(line);
            if (frame === undefined) continue;
            const json = parseStreamJson(frame);
            if (descriptor.wire.isContextRefusal?.(undefined, json)) {
              yield providerFailure(contextRefusalError());
              return;
            }
            if (isRecord(json) && isRecord(json.error))
              throw new ApiConnectionError(
                descriptor.wire.classifyFailure(500, json),
              );
            for (const delta of decoder.push(json)) {
              if (!current()) throw new ApiConnectionError('cancelled');
              if (!delta) continue;
              // The buffered runtime can stop a request while the discriminator
              // is arriving. Other consumers still see only validated JSON.
              if (
                !request.responseFormat ||
                execution?.privateStructuredDeltas
              ) {
                markStarted();
                yield providerSuccess({ type: 'text_delta', text: delta });
              }
            }
          }
        }
        if (packet.type === 'end') {
          const decoded = decoder.finish(request);
          if (!decoded) throw new ApiConnectionError('network');
          const result = checkResponseSchemas(decoded, request);
          if (!result.ok) {
            yield result;
            return;
          }
          const calls = result.value.toolCalls;
          // A length-limited response can still contain parseable JSON or a
          // complete-looking call. Neither authorizes a structured completion.
          if (
            request.responseFormat &&
            (result.value.finishReason === 'length_limit' ||
              (result.value.structuredOutput === undefined && !calls.length))
          ) {
            yield malformed(
              'The structured stream was incomplete.',
              readTerminalGenerationLimit(result.value),
            );
            return;
          }
          if (new Set(calls.map(call => call.id)).size !== calls.length)
            throw new ApiConnectionError('malformed');
          for (const toolCall of calls) {
            if (!current()) throw new ApiConnectionError('cancelled');
            markStarted();
            yield providerSuccess({ type: 'tool_call', toolCall });
          }
          if (!current()) throw new ApiConnectionError('cancelled');
          markStarted();
          yield providerSuccess({ type: 'completed', response: result.value });
          return;
        }
      }
      throw new ApiConnectionError('network');
    } catch (error) {
      yield current() && error instanceof ApiContextRefusalError
        ? providerFailure(contextRefusalError())
        : fail(!current() ? 'cancelled' : connectionErrorKind(error));
    }
  };
}
