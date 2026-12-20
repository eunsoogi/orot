import {
  reportedCacheTokens,
  type LanguageModelCapabilities,
  type TokenUsage,
} from '@orot/model-runtime';
import { reportModelStage, type ModelStageObserver } from './modelStageDiagnostics';

/** Classify the metric attached by the provider to this accepted response.
 * Zero is a reported count, not proof about all phases of a steered turn,
 * a cache-key miss, cross-turn continuity or any latency savings. */
export function observePromptCache(
  observer: ModelStageObserver | undefined,
  capabilities: LanguageModelCapabilities,
  usage: TokenUsage | undefined,
): void {
  if (!observer) return;
  const { cachedInputTokens: read, cacheCreationInputTokens: creation } = reportedCacheTokens(
    usage?.inputTokens ?? -1,
    usage?.cachedInputTokens,
    usage?.cacheCreationInputTokens,
  );
  if (capabilities.reportsCacheReadStatus) {
    const status =
      read === undefined ? 'unknown' : read === 0 ? 'reported_zero' : 'reported_positive';
    reportModelStage(observer, `chatgpt_prompt_cache_${status}`, 'completed');
  }
  if (read === undefined && creation === undefined) return;
  try {
    const pending = observer.cacheUsage?.(read, creation);
    if (pending) Promise.resolve(pending).catch(() => undefined);
  } catch {
    // Neither a missing native diagnostic nor a broken observer may invalidate an answer.
  }
}
