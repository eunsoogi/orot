/** Eagerly pull the first iterator step so lazy streams begin before a handoff witness is released. */
export function beginAsyncIterable<T>(iterable: AsyncIterable<T>): AsyncIterable<T> {
  const source = iterable[Symbol.asyncIterator]();
  const first = source.next();
  let pending = true;
  return {
    [Symbol.asyncIterator]: () => ({
      next(value?: unknown) {
        if (!pending) return source.next(value as never);
        pending = false;
        return first;
      },
      return: source.return?.bind(source),
      throw: source.throw?.bind(source),
    }),
  };
}
