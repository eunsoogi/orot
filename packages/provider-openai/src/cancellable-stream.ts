/** Registers at iteration start and closes the provider iterator immediately on abort.
 * `release` runs once the iteration ends, for a signal that links other signals. */
export function cancellableStream<T>(
  source: AsyncIterable<T>,
  signal?: AbortSignal,
  release?: () => void,
): AsyncIterable<T> {
  if (!signal) return source;
  return {
    [Symbol.asyncIterator]() {
      const iterator = source[Symbol.asyncIterator]();
      const cancel = () => {
        iterator.return?.().catch(() => undefined);
      };
      const clean = () => {
        signal.removeEventListener('abort', cancel);
        release?.();
      };
      if (signal.aborted) cancel();
      else signal.addEventListener('abort', cancel, { once: true });
      return {
        async next() {
          try {
            const result = await iterator.next();
            if (result.done) clean();
            return result;
          } catch (error) {
            clean();
            throw error;
          }
        },
        async return() {
          clean();
          return iterator.return ? iterator.return() : { done: true as const, value: undefined };
        },
      };
    },
  };
}
