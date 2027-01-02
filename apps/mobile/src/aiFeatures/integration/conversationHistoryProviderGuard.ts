import { providerFailure } from '@orot/model-runtime';
import type {
  LanguageModelProvider,
  ProviderError,
  ProviderResult,
} from '@orot/model-runtime';

const ownerChanged = () =>
  providerFailure({
    code: 'provider_unavailable',
    message: 'The selected model or request changed before dispatch.',
    retryable: false,
  });

/** Check that the same request and model choice still own each dispatch, after
 * runtime consent and tool waits. Never a check of the records it read. */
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
      if (!(await allowed(options?.signal))) return ownerChanged();
      const result = provider.generate(request, options);
      return observeFailure ? observe(await result) : result;
    },
    ...(provider.stream
      ? {
          async *stream(request, options) {
            if (!(await allowed(options?.signal))) {
              yield ownerChanged();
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
