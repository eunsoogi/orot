import type { MultiAgentWorkflowOptions } from '@orot/agent-runtime';
import { reportedCacheTokens } from '@orot/model-runtime';
import {
  providerDiagnostic,
  readProviderDiagnosticsBridge,
} from './diagnostics';

type Observer = NonNullable<MultiAgentWorkflowOptions['onModelStage']>;

/** Keep content-free stage events separate from optional, numeric cache diagnostics. */
export function conversationModelDiagnostics(next?: Observer): Observer {
  const observer: Observer = (stage, event) => {
    try {
      providerDiagnostic('rag', stage, event);
    } catch {
      // Diagnostics cannot suppress the caller's observer.
    }
    return next?.(stage, event);
  };
  observer.cacheUsage = (read, creation) => {
    const { cachedInputTokens, cacheCreationInputTokens } = reportedCacheTokens(
      Number.MAX_SAFE_INTEGER,
      read,
      creation,
    );
    if (
      cachedInputTokens === undefined &&
      cacheCreationInputTokens === undefined
    )
      return;
    try {
      readProviderDiagnosticsBridge()?.reportPromptCache?.(
        cachedInputTokens ?? null,
        cacheCreationInputTokens ?? null,
      );
    } catch {
      // A missing or older bridge must not change the accepted answer.
    }
    return next?.cacheUsage?.(cachedInputTokens, cacheCreationInputTokens);
  };
  return observer;
}
