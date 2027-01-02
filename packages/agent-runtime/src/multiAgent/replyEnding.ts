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
/** A report writes under its own output rules and has no limit of the app. Its task says
 * so, or the caller does when the same task also answers questions. */
export const isReportRun = ({
  task,
  reportReply,
}: {
  readonly task?: { readonly nativeEvidenceProgress?: 'until_unchanged' };
  readonly reportReply?: true;
}) => reportReply === true || task?.nativeEvidenceProgress === 'until_unchanged';

/** A real answer can be cut by its provider; presentation is independent of size. */
export interface ReplyEnding {
  readonly conversationReply?: true;
  readonly repeated?: true;
}

/** Applies to a conversation answer or report, not an auxiliary check of a preview.
 * Auxiliary checks are not replies to the person. The rule reads neither the
 * provider nor where the model runs. */
export function replyEnding<T>({
  options,
  modelCallPurpose,
  repeatingReply,
}: Pick<RuntimeContext<T>, 'options' | 'modelCallPurpose' | 'repeatingReply'>):
  ReplyEnding | undefined {
  if (modelCallPurpose || (!options.conversationReply && !isReportRun(options))) return undefined;
  return {
    ...(options.conversationReply && { conversationReply: true }),
    ...(repeatingReply && { repeated: true }),
  };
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

/** Recognize only the selected provider's genuine terminal reason. A complete
 * reply is never refused by an application length estimate. */
export function recognizeReplyEnding(
  provider: LanguageModelProvider,
  ending: ReplyEnding | undefined,
): LanguageModelProvider {
  if (!ending) return provider;
  const bound = (options?: LanguageModelExecutionOptions) => ({
    ...options,
    ...ending,
  });
  return {
    ...provider,
    async generate(request, options) {
      const result = await provider.generate(request, bound(options));
      return endedEarly(result, result.ok ? result.value : undefined) ?? result;
    },
    ...(provider.stream &&
      ({
        async *stream(
          request,
          options,
        ): AsyncGenerator<ProviderResult<LanguageModelStreamEvent>, void> {
          for await (const result of provider.stream!(request, bound(options))) {
            const event = result.ok ? result.value : undefined;
            const response = event?.type === 'completed' ? event.response : undefined;
            const early = endedEarly(result, response);
            if (early) {
              yield early;
              return;
            }
            yield result;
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
