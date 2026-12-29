import {
  carryTerminalGenerationLimit,
  providerFailure,
  readTerminalGenerationLimit,
  type LanguageModelExecutionOptions,
  type LanguageModelProvider,
  type LanguageModelResponse,
  type LanguageModelStreamEvent,
  type ProviderResult,
} from '@orot/model-runtime';
import type { ModelCallOutcome } from './modelCall';
import type { RuntimeContext } from './runtimeContext';
import { utf8ByteLength } from './protocol';

/** The part of a declared context window that one reply may fill. */
const WINDOW_SHARE = 8;
/** Used when the selected model declares no window. */
const UNDECLARED_WINDOW_LIMIT = 4096;
/** A high estimate of the text in one output token: recorded replies of the device model
 * hold 1.7 to 4.4 bytes. The count therefore reaches the limit no earlier than the
 * model's own tokens do, and never ends a reply that is within it. */
const BYTES_PER_TOKEN = 5;

/** The most output tokens one Conversation reply may produce. The rule reads the
 * declared window only, never the provider or where the model runs. */
export function replyOutputLimit(contextWindowTokens?: number): number {
  return contextWindowTokens !== undefined && contextWindowTokens >= WINDOW_SHARE
    ? Math.floor(contextWindowTokens / WINDOW_SHARE)
    : UNDECLARED_WINDOW_LIMIT;
}

/** A report writes under its own output rules and has no limit of the app. Its task says
 * so, or the caller does when the same task also answers questions. */
export const isReportRun = ({
  task,
  reportReply,
}: {
  readonly task?: { readonly nativeEvidenceProgress?: 'until_unchanged' };
  readonly reportReply?: true;
}) => reportReply === true || task?.nativeEvidenceProgress === 'until_unchanged';

/** How the replies of one run may end. `limit` is the app's own, which a report has not. */
export interface ReplyEnding {
  readonly limit?: number;
  readonly repeated?: true;
}

/** Set for every reply that is asked for once more after its output was cut: an
 * answer with a limit and every report. An auxiliary check of a preview is not a reply
 * to the person. The rule reads neither the provider nor where the model runs. */
export function replyEnding<T>({
  options,
  modelCallPurpose,
  repeatingReply,
}: Pick<RuntimeContext<T>, 'options' | 'modelCallPurpose' | 'repeatingReply'>):
  ReplyEnding | undefined {
  const { replyOutputLimit: limit } = options;
  if (modelCallPurpose || (limit === undefined && !isReportRun(options))) return undefined;
  return { ...(limit !== undefined && { limit }), ...(repeatingReply && { repeated: true }) };
}

const outputLimitReached = () =>
  providerFailure<never>({
    code: 'output_length_limit',
    message: 'The reply reached its output limit.',
    retryable: false,
  });

const sizeLimitCodes = new Set<string>([
  'output_length_limit',
  'context_limit',
  'report_context_limit',
]);

/** A reply that its provider ended early is a failure, whatever its text looks like. */
function endedEarly<T>(result: ProviderResult<T>, response?: LanguageModelResponse) {
  if (!result.ok && sizeLimitCodes.has(result.error.code)) return result;
  const terminal = result.ok ? response : result.error;
  const limit = terminal && readTerminalGenerationLimit(terminal);
  if (limit === 'context_window')
    return providerFailure<never>(
      carryTerminalGenerationLimit(
        {
          code: 'context_limit' as const,
          message: 'The context window filled during the reply.',
          retryable: false,
        },
        limit,
      ),
    );
  return limit || response?.finishReason === 'length_limit' ? outputLimitReached() : undefined;
}

/** Ends a reply at the limit on every route, and fails one that its provider ended early.
 * It measures size, never time. The text that did arrive stays private: a failure
 * carries none of it. Without `ending` the provider is unchanged. */
export function limitReplyOutput(
  provider: LanguageModelProvider,
  ending: ReplyEnding | undefined,
): LanguageModelProvider {
  if (!ending) return provider;
  const { limit, repeated } = ending;
  const exceeds = (bytes: number) => limit !== undefined && bytes > limit * BYTES_PER_TOKEN;
  const bound = (options?: LanguageModelExecutionOptions) => ({
    ...options,
    ...(limit !== undefined && { replyOutputLimit: limit }),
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
 * fit. A request that was itself too large delivers no text and is not a cut reply.
 * `report_context_limit` comes only from a provider that named the reply as the cause. */
export function isCutReply(outcome: ModelCallOutcome | undefined): outcome is CutReply {
  return (
    outcome?.status === 'unavailable' &&
    (outcome.errorCode === 'output_length_limit' ||
      outcome.errorCode === 'report_context_limit' ||
      (outcome.errorCode === 'context_limit' && outcome.partialStream === true))
  );
}

/** Only an output cutoff can justify sending the same reply request again.
 * A documented context refusal remains terminal, even after partial text.
 * Journal classification stays independent of this execution decision. */
export function isRepeatableCutReply(outcome: ModelCallOutcome | undefined): outcome is CutReply {
  return isCutReply(outcome) && outcome.errorCode === 'output_length_limit';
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
  return errorCode === 'output_length_limit' ||
    errorCode === 'context_limit' ||
    errorCode === 'report_context_limit'
    ? { status: 'unavailable', errorCode, partialStream: true }
    : undefined;
}
