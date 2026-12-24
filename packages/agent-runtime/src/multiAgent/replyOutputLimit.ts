import {
  providerFailure,
  readTerminalGenerationLimit,
  type LanguageModelExecutionOptions,
  type LanguageModelProvider,
  type LanguageModelResponse,
  type LanguageModelStreamEvent,
  type ProviderResult,
} from '@orot/model-runtime';
import type { ModelCallOutcome } from './modelCall';
import { utf8ByteLength } from './protocol';

/** The part of a declared context window that one reply may fill. */
const WINDOW_SHARE = 8;
/** Used when the selected model declares no window. */
const UNDECLARED_WINDOW_LIMIT = 4096;
/** A low estimate of the text in one output token: recorded Korean replies of the
 * device model use 2.8 to 3.7 bytes. The count therefore reaches the limit no earlier
 * than the model's own tokens do, and never ends a reply that is within it. */
const BYTES_PER_TOKEN = 4;

/** The most output tokens one Conversation reply may produce. The rule reads the
 * declared window only, never the provider or where the model runs. */
export function replyOutputLimit(contextWindowTokens?: number): number {
  return contextWindowTokens !== undefined && contextWindowTokens >= WINDOW_SHARE
    ? Math.floor(contextWindowTokens / WINDOW_SHARE)
    : UNDECLARED_WINDOW_LIMIT;
}

const outputLimitReached = () =>
  providerFailure<never>({
    code: 'output_length_limit',
    message: 'The reply reached its output limit.',
    retryable: false,
  });

/** A reply that its provider ended early is a failure, whatever its text looks like. */
function endedEarly<T>(result: ProviderResult<T>, response?: LanguageModelResponse) {
  const terminal = result.ok ? response : result.error;
  const limit = terminal && readTerminalGenerationLimit(terminal);
  if (limit === 'context_window')
    return providerFailure<never>({
      code: 'context_limit',
      message: 'The context window filled during the reply.',
      retryable: false,
    });
  return limit || response?.finishReason === 'length_limit' ? outputLimitReached() : undefined;
}

/** Ends a reply at the limit on every route. It measures size, never time. The text
 * that did arrive stays private: a failure carries none of it. */
export function limitReplyOutput(
  provider: LanguageModelProvider,
  limit: number | undefined,
  repeated?: true,
): LanguageModelProvider {
  if (limit === undefined) return provider;
  const exceeds = (bytes: number) => bytes > limit * BYTES_PER_TOKEN;
  const bound = (options?: LanguageModelExecutionOptions) => ({
    ...options,
    replyOutputLimit: limit,
    ...(repeated && { repeated }),
  });
  return {
    ...provider,
    async generate(request, options) {
      const result = await provider.generate(request, bound(options));
      const early = endedEarly(result, result.ok ? result.value : undefined);
      if (early) return early;
      return result.ok && exceeds(utf8ByteLength(result.value.text))
        ? outputLimitReached()
        : result;
    },
    ...(provider.stream &&
      ({
        async *stream(
          request,
          options,
        ): AsyncGenerator<ProviderResult<LanguageModelStreamEvent>, void> {
          let bytes = 0;
          // Leaving this loop returns the iterator, which stops the provider's request.
          for await (const result of provider.stream!(request, bound(options))) {
            const event = result.ok ? result.value : undefined;
            const response = event?.type === 'completed' ? event.response : undefined;
            const early = endedEarly(result, response);
            if (early) {
              yield early;
              return;
            }
            if (event?.type === 'text_delta') bytes += utf8ByteLength(event.text);
            else if (event?.type === 'text_snapshot') bytes = utf8ByteLength(event.text);
            else if (response) bytes = utf8ByteLength(response.text);
            // The event that crosses the limit shows that text arrived, so it is passed on.
            if (!response) yield result;
            if (exceeds(bytes)) {
              yield outputLimitReached();
              return;
            }
            if (response) yield result;
          }
        },
      } satisfies Pick<LanguageModelProvider, 'stream'>)),
  };
}

type CutReply = Extract<ModelCallOutcome, { readonly status: 'unavailable' }>;

/** A reply that reached its limit, or that filled the window after its request had
 * fit. A request that was itself too large delivers no text and is not a cut reply. */
export function isCutReply(outcome: ModelCallOutcome | undefined): outcome is CutReply {
  return (
    outcome?.status === 'unavailable' &&
    (outcome.errorCode === 'output_length_limit' ||
      (outcome.errorCode === 'context_limit' && outcome.partialStream === true))
  );
}

/** What the operation journal keeps of a cut reply: its cause and none of its text. */
export function cutReplyRecord(outcome: ModelCallOutcome): string | undefined {
  return isCutReply(outcome)
    ? JSON.stringify({ cutReply: { errorCode: outcome.errorCode } })
    : undefined;
}

/** Rebuilds the outcome from that record. */
export function restoreCutReply(value: unknown): ModelCallOutcome | undefined {
  const { errorCode } = (value ?? {}) as { readonly errorCode?: unknown };
  return errorCode === 'output_length_limit' || errorCode === 'context_limit'
    ? { status: 'unavailable', errorCode, partialStream: true }
    : undefined;
}
