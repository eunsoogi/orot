import { RecapSourceChangedError } from '@orot/domain';
import type { RecapResult, TranscriptEvidenceSegment } from '@orot/domain';
import type { RecapCompletionOutcome } from './recapCompletion';

export interface AutomaticRecapPorts {
  bindingKey?(sourceId: string): Promise<string>;
  readCurrent(sourceId: string): Promise<RecapResult | null>;
  extract(
    sourceId: string,
    segments: readonly TranscriptEvidenceSegment[],
    signal: AbortSignal,
  ): Promise<RecapCompletionOutcome>;
  cache(result: RecapResult): Promise<RecapResult | null | void>;
  /** Must revalidate and commit even when no question has evidence. */
  saveOfficial(result: RecapResult): Promise<unknown>;
  beginStatus?(sourceId: string): Promise<(status: string) => Promise<void>>;
  /** Only a verified source correction or fully retired question set may start
   * another analysis. Arbitrary write errors are never retried. */
  restartSource?(
    result: RecapResult,
    reason: 'corrected' | 'questions-retired',
  ): Promise<readonly TranscriptEvidenceSegment[] | null>;
}

const active = new Map<
  string,
  Promise<RecapCompletionOutcome | { status: 'saved' | 'save_failed' }>
>();

/** Cache survives a failed official write; only a committed official write can yield saved. */
export function createAutomaticRecapWorkflow(ports: AutomaticRecapPorts) {
  return async function run(
    sourceId: string,
    segments: readonly TranscriptEvidenceSegment[],
    signal: AbortSignal,
  ) {
    const binding = (await ports.bindingKey?.(sourceId)) ?? '';
    const key = JSON.stringify([sourceId, binding]);
    const existing = active.get(key);
    if (existing) return existing;
    const work = (async (): Promise<
      RecapCompletionOutcome | { status: 'saved' | 'save_failed' }
    > => {
      if (signal.aborted) return { status: 'cancelled' };
      const recordStatus = await ports.beginStatus?.(sourceId);
      const cancelled = async () => {
        await recordStatus?.('cancelled');
        return { status: 'cancelled' as const };
      };
      await recordStatus?.('analyzing');
      let result: RecapResult | null;
      try {
        result = await ports.readCurrent(sourceId);
      } catch {
        await recordStatus?.('save_failed');
        return { status: 'save_failed' };
      }
      let currentSegments = segments;
      const restart = async (previous: RecapResult, reason: unknown) => {
        if (signal.aborted || !ports.restartSource) return false;
        if (
          !(reason instanceof RecapSourceChangedError) &&
          reason !== 'questions-retired'
        )
          return false;
        const next = await ports
          .restartSource(
            previous,
            reason === 'questions-retired' ? reason : 'corrected',
          )
          .catch(() => null);
        if (!next || signal.aborted) return false;
        currentSegments = next;
        result = null;
        await recordStatus?.('analyzing');
        return true;
      };
      for (;;) {
        if (!result) {
          let extracted: RecapCompletionOutcome;
          try {
            extracted = await ports.extract(sourceId, currentSegments, signal);
          } catch {
            await recordStatus?.('save_failed');
            return { status: 'save_failed' };
          }
          if (extracted.status !== 'result') {
            await recordStatus?.(extracted.status);
            return extracted;
          }
          if (signal.aborted) return cancelled();
          result = extracted.value;
          try {
            const cached = await ports.cache(result);
            if (cached === null) {
              if (await restart(result, 'questions-retired')) continue;
              await recordStatus?.('no_questions');
              return { status: 'no_questions' };
            }
            if (cached) result = cached;
          } catch (error) {
            if (result && (await restart(result, error))) continue;
            if (signal.aborted) return cancelled();
            await recordStatus?.('save_failed');
            return { status: 'save_failed' };
          }
        }
        if (signal.aborted) return cancelled();
        try {
          await recordStatus?.('saving');
          // Once the official transaction starts it may commit; check immediately before it.
          if (signal.aborted) return cancelled();
          if ((await ports.saveOfficial(result)) === 'no_questions') {
            if (await restart(result, 'questions-retired')) continue;
            await recordStatus?.('no_questions');
            return { status: 'no_questions' };
          }
          return { status: 'saved' };
        } catch (error) {
          if (result && (await restart(result, error))) continue;
          if (signal.aborted) return cancelled();
          await recordStatus?.('save_failed');
          return { status: 'save_failed' };
        }
      }
    })();
    active.set(key, work);
    work.then(
      () => active.delete(key),
      () => active.delete(key),
    );
    return work;
  };
}
