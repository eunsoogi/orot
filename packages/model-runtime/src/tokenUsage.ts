/** Inclusive prompt counts. Cache reads and creations are disjoint parts of inputTokens. */
export interface TokenUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly cachedInputTokens?: number;
  readonly cacheCreationInputTokens?: number;
}

/** Never coerce a wire value or substitute zero for a missing measurement. */
export function tokenCount(value: unknown, maximum = Number.MAX_SAFE_INTEGER): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= maximum
    ? value
    : undefined;
}

/** Project only numeric, possible counts. A malformed optional field cannot fail an answer. */
export function reportedCacheTokens(
  input: number,
  read: unknown,
  creation?: unknown,
): Pick<TokenUsage, 'cachedInputTokens' | 'cacheCreationInputTokens'> {
  if (tokenCount(input) === undefined) return {};
  const cachedInputTokens = tokenCount(read, input);
  const cacheCreationInputTokens = tokenCount(creation, input - (cachedInputTokens ?? 0));
  return {
    ...(cachedInputTokens === undefined ? {} : { cachedInputTokens }),
    ...(cacheCreationInputTokens === undefined ? {} : { cacheCreationInputTokens }),
  };
}
