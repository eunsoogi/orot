import type { LanguageModelProvider } from '@orot/model-runtime';
import type { CalendarClassificationCache } from '@orot/storage';

/** Keep consent/evidence in the canonical workflow; fence the actual adapter start after those awaits. */
export function guardCacheOwner(
  provider: LanguageModelProvider,
  cache: CalendarClassificationCache,
  generation: number,
  signal: AbortSignal,
  reprove?: () => Promise<unknown>,
): LanguageModelProvider {
  async function ensureReusedCurrent() {
    if (reprove && !(await reprove()))
      throw new Error('Cached Calendar evidence changed.');
  }
  return {
    ...provider,
    async generate(request, options) {
      if (reprove) await ensureReusedCurrent();
      const admitted = await cache.startIfCurrent(generation, signal, () => {
        if (options?.signal?.aborted)
          throw new Error('Calendar provider authorization retired.');
        const pending = provider.generate(request, options);
        pending.catch(() => undefined);
        return pending;
      });
      return admitted.value;
    },
    ...(provider.stream
      ? {
          async *stream(
            request: Parameters<LanguageModelProvider['generate']>[0],
            options?: Parameters<LanguageModelProvider['generate']>[1],
          ) {
            if (reprove) await ensureReusedCurrent();
            const admitted = await cache.startIfCurrent(
              generation,
              signal,
              () => {
                if (options?.signal?.aborted)
                  throw new Error('Calendar provider authorization retired.');
                const owned = provider.stream!(request, options)[
                  Symbol.asyncIterator
                ]();
                const first = owned.next();
                first.catch(() => undefined);
                return { owned, first };
              },
            );
            try {
              let result = await admitted.value.first;
              while (!result.done) {
                yield result.value;
                result = await admitted.value.owned.next();
              }
            } finally {
              await admitted.value.owned.return?.();
            }
          },
        }
      : {}),
  };
}
