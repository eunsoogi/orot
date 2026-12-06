import {
  type CalendarClassificationCache,
  type CachedCalendarDecision,
} from '@orot/storage';
import { t } from '../i18n';
import {
  canStoreClassifiedCalendarBatches,
  reviewExactCalendarCandidates,
} from './calendarClassificationWitnesses';
import {
  classifyCalendarEvents,
  type ClassifyCalendarEventsInput,
  type ClassificationRunResult,
} from './classificationWorkflow';
import {
  createCalendarSnapshotProof,
  type CalendarSourceWindow,
} from './calendarSnapshotProof';
import { guardCacheOwner } from './guardCalendarCacheOwner';

/** Reuse only an unchanged witness reread in a fresh, fully authorized EventKit snapshot.
 * Remote authorization still runs in the canonical workflow for actual misses only.
 */
export async function classifyCalendarEventsIncrementally(
  input: ClassifyCalendarEventsInput & {
    readonly onWorkPlan?: (missingCount: number) => void;
    /**
     * Window of the read that produced `events`. Freshness proofs must
     * re-read this same window: a different window (for example "now" instead
     * of local midnight) changes the event count and rejects every run.
     */
    readonly sourceWindow?: CalendarSourceWindow | null;
  },
  cache: CalendarClassificationCache | undefined,
): Promise<ClassificationRunResult> {
  // Legacy adapters without persistent native verification keep their existing manual workflow.
  if (!cache || !input.bridge.listUpcomingEvents) {
    input.onWorkPlan?.(input.events.length);
    return classifyCalendarEvents(input);
  }
  const { keys, candidates: base } = reviewExactCalendarCandidates(
    input.events,
  );
  const rejected = (
    status: 'cancelled' | 'unavailable',
  ): ClassificationRunResult => ({
    status,
    // An unavailable rejection here always means the calendar snapshot or its
    // cache ownership could not be re-proved. Report that instead of a generic
    // failure; nothing was committed, so cached verdicts remain intact.
    ...(status === 'unavailable'
      ? {
          failure: {
            status: 'stale_evidence' as const,
            batchNumber: 0,
            elapsedMs: 0,
          },
        }
      : {}),
    candidates: base,
    completedBatches: 0,
    totalBatches: 0,
  });
  if (input.signal.aborted) return rejected('cancelled');
  // A recurring occurrence without an original identity or a duplicate native
  // key cannot safely be cached. Leave it for explicit manual review, not every AI rerun.
  if (keys.length && !keys.some(Boolean)) {
    input.onWorkPlan?.(0);
    return {
      status: 'complete',
      candidates: base,
      completedBatches: 0,
      totalBatches: 0,
    };
  }
  const readCurrentSnapshot = createCalendarSnapshotProof(input, keys);
  if (!(await readCurrentSnapshot()))
    return rejected(input.signal.aborted ? 'cancelled' : 'unavailable');
  const selected = keys.flatMap(key => (key ? [key.occurrence] : []));
  const { generation, rows: cached } = await cache.read(selected, input.signal);
  if (input.signal.aborted) return rejected('cancelled');
  const cachedById = new Map(cached.map(item => [item.occurrence, item]));
  const reused = keys.map(key =>
    key && cachedById.get(key.occurrence)?.revision === key.revision
      ? cachedById.get(key.occurrence)
      : undefined,
  );
  const missing = input.events.flatMap((event, index) =>
    keys[index] && !reused[index] ? [{ event, index }] : [],
  );
  input.onWorkPlan?.(missing.length);
  const hasReused = reused.some(Boolean);
  const compose = (fresh: ClassificationRunResult, includeReused: boolean) => {
    const candidates = base.slice();
    for (let index = 0; index < missing.length; index++) {
      const item = missing[index]!;
      const candidate = fresh.candidates[index];
      if (candidate)
        candidates[item.index] = {
          ...candidate,
          candidateId: base[item.index]!.candidateId,
        };
    }
    if (includeReused) {
      for (let index = 0; index < reused.length; index++) {
        const decision = reused[index];
        if (!decision) continue;
        candidates[index] = {
          ...base[index]!,
          status: 'classified',
          reusedClassification: true,
          classification: decision.classification,
          uncertainty: decision.uncertainty,
          reason: t(
            `medicalAppointments.classification.${decision.classification}`,
          ),
        };
      }
    }
    return { ...fresh, candidates };
  };
  const result = missing.length
    ? await classifyCalendarEvents({
        ...input,
        events: missing.map(({ event }) => event),
        provider: guardCacheOwner(
          input.provider,
          cache,
          generation,
          input.signal,
          hasReused ? readCurrentSnapshot : undefined,
        ),
        onProgress: progress => input.onProgress?.(compose(progress, false)),
      })
    : {
        status: 'complete' as const,
        candidates: [],
        completedBatches: 0,
        totalBatches: 0,
      };
  if (input.signal.aborted) return rejected('cancelled');
  if (!canStoreClassifiedCalendarBatches(result)) return compose(result, false);
  const staged: CachedCalendarDecision[] = [];
  for (let index = 0; index < missing.length; index++) {
    const key = keys[missing[index]!.index];
    const verdict = result.candidates[index];
    if (
      key &&
      verdict?.status === 'classified' &&
      verdict.classification &&
      verdict.uncertainty
    )
      staged.push({
        ...key,
        classification: verdict.classification,
        uncertainty: verdict.uncertainty,
      });
  }
  // Cached rows bypass the model workflow's evidence check. Before pruning or
  // persisting, re-read the exact occurrence revisions after all awaited work.
  const terminal = await readCurrentSnapshot();
  if (!terminal)
    return rejected(input.signal.aborted ? 'cancelled' : 'unavailable');
  // A partial or ambiguous snapshot cannot prove a source was removed.
  const pruneTo =
    result.status === 'complete' && terminal.complete
      ? terminal.liveKeys.map(key => key!.occurrence)
      : undefined;
  await cache.commit(generation, staged, pruneTo, input.signal);
  if (input.signal.aborted) return rejected('cancelled');
  // A native edit while the protected write awaited must not publish cached
  // hits or the completed rows of an admitted partial result.
  if (hasReused || result.status === 'partial') {
    if (!(await readCurrentSnapshot()))
      return rejected(input.signal.aborted ? 'cancelled' : 'unavailable');
    try {
      // A wipe during the final native read retires the whole result.
      await cache.startIfCurrent(generation, input.signal, () => undefined);
    } catch {
      return rejected(input.signal.aborted ? 'cancelled' : 'unavailable');
    }
  }
  if (result.status !== 'complete') return compose(result, false);
  return input.events.length
    ? compose(result, true)
    : { ...result, status: 'empty' };
}
