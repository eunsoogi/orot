import {
  providerFailure,
  type LanguageModelProvider,
  type LanguageModelStreamEvent,
  type ProviderResult,
} from '@orot/model-runtime';
import { readTerminalGenerationLimit } from './trustedTerminalGenerationLimit';

function classify<T>(outcome: ProviderResult<T>, terminal: object) {
  const limit = readTerminalGenerationLimit(terminal);
  if (!limit) return outcome;
  return providerFailure<T>({
    code: limit === 'context_window' ? 'context_limit' : 'output_length_limit',
    message:
      limit === 'context_window'
        ? 'The selected model reached its context window during generation.'
        : 'The selected model reached its generation length limit.',
    retryable: false,
  });
}

/** Only an admitted external report interprets exact terminal provenance.
 * Ordinary conversation and Apple native or Private Cloud keep their existing behavior. */
export function reportOutputLengthProvider(
  provider: LanguageModelProvider,
  remote: boolean,
): LanguageModelProvider {
  if (!remote || provider.capabilities.nativeVisitToolGuidance === true)
    return provider;
  const stream = provider.stream?.bind(provider);
  const observedStream: LanguageModelProvider['stream'] = stream
    ? async function* (request, options) {
        for await (const result of stream(request, options)) {
          const outgoing = !result.ok
            ? classify<LanguageModelStreamEvent>(result, result.error)
            : result.value.type === 'completed'
              ? classify(result, result.value.response)
              : result;
          yield outgoing;
          if (outgoing !== result) return;
        }
      }
    : undefined;
  return {
    ...provider,
    async generate(request, options) {
      const result = await provider.generate(request, options);
      return classify(result, result.ok ? result.value : result.error);
    },
    ...(observedStream && { stream: observedStream }),
  };
}
