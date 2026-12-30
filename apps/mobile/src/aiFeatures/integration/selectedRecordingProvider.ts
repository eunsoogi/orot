import { nativeHandoffFence } from '../../providers/recording/nativeHandoffFence';
import {
  beginAsyncIterable,
  providerFailure,
  type LanguageModelProvider,
} from '@orot/model-runtime';

const stale = () =>
  providerFailure({
    code: 'provider_unavailable',
    message: 'The selected source is not available for dispatch.',
    retryable: false,
  });

/** Check the device protection and the owner of this Send at the innermost
 * synchronous adapter handoff. This cannot make an external network send atomic. */
export function guardSelectedRecordingProvider(
  provider: LanguageModelProvider,
  protectedCurrent: () => Promise<boolean>,
  current: () => boolean,
): LanguageModelProvider {
  const admitted = async () => {
    try {
      return (await protectedCurrent()) && current();
    } catch {
      return false;
    }
  };
  const handoff = nativeHandoffFence(provider);
  if (handoff) {
    // A wrapped adapter object that cannot honor the innermost fence is not safe to use here.
    if (handoff.kind === 'refused')
      return {
        ...provider,
        generate: async () => stale(),
        async *stream() {
          yield stale();
        },
      };
    return handoff.withFence(async () =>
      (await admitted()) ? { current, dispose() {} } : undefined,
    );
  }
  return {
    ...provider,
    async generate(request, options) {
      if (!(await admitted()) || options?.signal?.aborted || !current())
        return stale();
      return provider.generate(request, options);
    },
    ...(provider.stream
      ? {
          async *stream(request, options) {
            if (!(await admitted()) || options?.signal?.aborted || !current()) {
              yield stale();
              return;
            }
            yield* beginAsyncIterable(provider.stream!(request, options));
          },
        }
      : {}),
  };
}
