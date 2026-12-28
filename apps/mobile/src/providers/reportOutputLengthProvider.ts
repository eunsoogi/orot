import {
  carryTerminalGenerationLimit,
  providerFailure,
  readTerminalGenerationLimit,
  type LanguageModelProvider,
  type LanguageModelRequest,
  type LanguageModelStreamEvent,
  type ProviderResult,
} from '@orot/model-runtime';
import { bindPossibilityCompletion } from './apiKey/responseSchemaCheck';
import { bindDailyReportTaskTerminalSelection } from './dailyReportTerminalSelection';

type ContextLimitCode = 'context_limit' | 'report_context_limit';

function classify<T>(
  outcome: ProviderResult<T>,
  terminal: object,
  contextLimitCode: ContextLimitCode,
) {
  const limit = readTerminalGenerationLimit(terminal);
  if (!limit) return outcome;
  return providerFailure<T>(
    carryTerminalGenerationLimit(
      {
        code:
          limit === 'context_window' ? contextLimitCode : 'output_length_limit',
        message:
          limit === 'context_window'
            ? 'The selected model reached its context window during generation.'
            : 'The selected model reached its generation length limit.',
        retryable: false,
      },
      limit,
    ),
  );
}

/** Only an admitted external report interprets exact terminal provenance.
 * Ordinary conversation and Apple native or Private Cloud keep their existing behavior. */
export function reportOutputLengthProvider(
  provider: LanguageModelProvider,
  remote: boolean,
  scope?: 'routed' | 'owned-possibility' | 'owned-daily',
): LanguageModelProvider {
  if (
    !remote ||
    provider.capabilities.processing === 'on-device' ||
    provider.capabilities.nativeVisitToolGuidance === true
  )
    return provider;
  // A routed report distinguishes the exact authenticated context terminal
  // from a provider's generic context error after the graph drops metadata.
  const contextLimitCode: ContextLimitCode = scope
    ? 'report_context_limit'
    : 'context_limit';
  const bind = (request: LanguageModelRequest) =>
    scope === 'owned-possibility'
      ? bindPossibilityCompletion(request)
      : scope === 'owned-daily'
        ? bindDailyReportTaskTerminalSelection(request)
        : request;
  const stream = provider.stream?.bind(provider);
  const observedStream: LanguageModelProvider['stream'] = stream
    ? async function* (request, options) {
        for await (const result of stream(bind(request), options)) {
          const outgoing = !result.ok
            ? classify<LanguageModelStreamEvent>(
                result,
                result.error,
                contextLimitCode,
              )
            : result.value.type === 'completed'
              ? classify(result, result.value.response, contextLimitCode)
              : result;
          yield outgoing;
          if (outgoing !== result) return;
        }
      }
    : undefined;
  const retireToolCallback = provider.retireToolCallback?.bind(provider);
  return {
    ...provider,
    ...(retireToolCallback && { retireToolCallback }),
    async generate(request, options) {
      const result = await provider.generate(bind(request), options);
      return classify(
        result,
        result.ok ? result.value : result.error,
        contextLimitCode,
      );
    },
    ...(observedStream && { stream: observedStream }),
  };
}
