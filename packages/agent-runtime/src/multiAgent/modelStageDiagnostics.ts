import type { TelemetryEvent, TelemetryOperation, TelemetrySink } from '@orot/model-runtime';
import type { ProviderCallOutcome } from './modelCall';

/** Observation boundaries, not provider-success or physical cancellation acknowledgments. */
type PromptCacheStage =
  | 'chatgpt_prompt_cache_unknown'
  | 'chatgpt_prompt_cache_reported_zero'
  | 'chatgpt_prompt_cache_reported_positive';
export type ModelStage =
  | 'consent_wait'
  | 'provider_wait'
  | 'staged_consulted_scout_wait'
  | 'staged_consulted_read_wait'
  | 'staged_consulted_writer_wait'
  | 'evidence_check'
  | 'response_correction'
  | 'tool_search_wait'
  | 'tool_result_evidence_check'
  | PromptCacheStage;
export interface ModelStageObserver {
  (stage: ModelStage, event: 'started' | 'completed'): void | Promise<void>;
  /** Only validated counts may cross this optional path. Absence is never reported as zero. */
  cacheUsage?(read?: number, creation?: number): void | Promise<void>;
}

export function reportModelStage(
  observer: ModelStageObserver | undefined,
  stage: ModelStage,
  event: 'started' | 'completed',
): void {
  try {
    const pending = observer?.(stage, event);
    if (pending) Promise.resolve(pending).catch(() => undefined);
  } catch {
    // Diagnostics cannot alter consent, dispatch, source validation or the returned outcome.
  }
}

/** Exposes only closed tokens. Neither values nor thrown errors are passed to diagnostics. */
export async function observeModelStage<T>(
  observer: ModelStageObserver | undefined,
  stage: ModelStage,
  work: () => Promise<T>,
): Promise<T> {
  reportModelStage(observer, stage, 'started');
  try {
    return await work();
  } finally {
    // Completed means this observed wait ended, including denial, failure or cancellation.
    reportModelStage(observer, stage, 'completed');
  }
}

/** Record only the closed operation outcome and elapsed duration, never request content. */
export function recordModelCallTelemetry(
  sink: TelemetrySink | undefined,
  operation: TelemetryOperation,
  startedAt: number,
  result: ProviderCallOutcome,
): void {
  if (!sink) return;
  const event: TelemetryEvent = {
    operation,
    outcome:
      result.status === 'response'
        ? 'success'
        : result.status === 'cancelled'
          ? 'cancelled'
          : 'error',
    durationMs: Math.max(0, Date.now() - startedAt),
    ...(result.status === 'unavailable' ? { errorCode: result.errorCode } : {}),
  };
  try {
    const pending = sink.record(event);
    if (pending && typeof pending.then === 'function') {
      Promise.resolve(pending).catch(() => undefined);
    }
  } catch {
    // A sink is best-effort and never receives or logs the request itself.
  }
}
