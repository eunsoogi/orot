import { reportedCacheTokens, type TokenUsage } from '@orot/model-runtime';

/** LangChain details partition the reported prompt. They do not increase its total. */
export function cachedTokenDetails(usage: TokenUsage) {
  const { cachedInputTokens: read, cacheCreationInputTokens: creation } = reportedCacheTokens(
    usage.inputTokens,
    usage.cachedInputTokens,
    usage.cacheCreationInputTokens,
  );
  if (read === undefined && creation === undefined) return {};
  return {
    input_token_details: {
      ...(read === undefined ? {} : { cache_read: read }),
      ...(creation === undefined ? {} : { cache_creation: creation }),
    },
  };
}
