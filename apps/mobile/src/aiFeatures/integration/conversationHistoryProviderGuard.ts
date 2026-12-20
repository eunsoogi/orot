import { providerFailure } from '@orot/model-runtime';
import type {
  LanguageModelProvider,
  ProviderError,
  ProviderResult,
} from '@orot/model-runtime';

const staleHistory = () =>
  providerFailure({
    code: 'provider_unavailable',
    message: 'Conversation history changed before dispatch.',
    retryable: false,
  });

/** Recheck retained lineage at each provider dispatch, after runtime consent and tool waits. */
export function guardConversationHistoryProvider(
  provider: LanguageModelProvider,
  isCurrent: () => Promise<boolean> | boolean,
  observeFailure?: (error: ProviderError) => void,
): LanguageModelProvider {
  const allowed = async (signal?: AbortSignal) => {
    if (signal?.aborted) return false;
    try {
      return (await isCurrent()) && !signal?.aborted;
    } catch {
      return false;
    }
  };
  const observe = <T>(result: ProviderResult<T>) => {
    if (!result.ok) observeFailure?.(result.error);
    return result;
  };
  return {
    ...provider,
    async generate(request, options) {
      if (!(await allowed(options?.signal))) return staleHistory();
      const result = provider.generate(request, options);
      return observeFailure ? observe(await result) : result;
    },
    ...(provider.stream
      ? {
          async *stream(request, options) {
            if (!(await allowed(options?.signal))) {
              yield staleHistory();
              return;
            }
            const results = provider.stream!(request, options);
            if (observeFailure) {
              for await (const result of results) yield observe(result);
            } else yield* results;
          },
        }
      : {}),
  };
}

/** Leave provider identity and behavior untouched when no retained lineage was admitted. */
export function guardHistory<T extends { provider: LanguageModelProvider }>(
  execution: T,
  isCurrent: () => Promise<boolean> | boolean,
  hasHistory: boolean,
): T {
  return hasHistory
    ? {
        ...execution,
        provider: guardConversationHistoryProvider(
          execution.provider,
          isCurrent,
        ),
      }
    : execution;
}
