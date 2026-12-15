import type { LanguageModelProvider } from '@orot/model-runtime';
import { appleFoundationModelsProvider } from './apple';
import { openAppleDailyHandoff } from './apple/dailyHandoff';

/** Bind the protected continuation to the exact selected instance before
 * receipt observers wrap it. Neither a matching ID nor a copy owns this port. */
export function bindDailyDocumentHandoff(
  original: LanguageModelProvider,
  observed: LanguageModelProvider,
) {
  if (original !== appleFoundationModelsProvider) return;
  return (runId: string) => openAppleDailyHandoff(observed, runId);
}
