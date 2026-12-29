import { registerScopedHealthContextReader } from './scopedHealthContextReader';
import { reportCacheDecision } from './reportCalculationDiagnostic';
import { readCommittedReports, sameGeneration } from './reportTransaction';
export { HealthContextChangedError } from './healthContextChangedError';
import { healthContextReportCacheKey } from './reportCacheKey';
import { immutableReportSnapshot } from './committedReportScope';
import { registerHealthContextReadOwner } from './healthContextReadOperation';
import type { HealthContextTopicReader } from './topicReader';
import { registerMovingWindowReader } from './movingWindowReader';
import { ensureMemoryOnlyTempStore } from '../../storage/memoryOnlyTempStore';
import type { SqlDatabase } from '@orot/storage';
import {
  readHealthContextGeneration,
  ensureHealthContextGeneration,
} from './generation';
import { provePreinstalledHealthGeneration } from './preinstalledHealthGeneration';
import type {
  HealthContextReport,
  HealthContextTopic,
  HealthContextWindow,
} from './types';
import { HEALTH_CONTEXT_TOPICS } from './types';
import { traceHealthContext, type HealthContextTrace } from './trace';
import {
  readHealthContextCalendar,
  type HealthContextCalendarScope,
} from './calendarReadScope';
import { healthContextCalendarParameter } from './calendarSql';
import {
  readHealthContextReport as calculateHealthContextReport,
  readHealthContextTopicReports,
} from './healthContextReport';
import { registerHealthPatternMeasurementAggregates } from './healthPatternMeasurementReader';
export const readHealthContextReport = calculateHealthContextReport;

export type HealthContextReader = (
  window: HealthContextWindow,
  topics: readonly HealthContextTopic[],
  signal?: AbortSignal,
  trace?: HealthContextTrace,
) => Promise<HealthContextReport>;

/** One bounded report per health topic may be reused only while the protected dataset generation remains current. */
export function createHealthContextReader(
  database: SqlDatabase,
): HealthContextReader {
  let ready: Promise<void> | undefined;
  const prepare = async (trace?: HealthContextTrace) => {
    trace?.('preparation', 'started');
    // Standalone source restoration must preserve the same privacy boundary as the local evidence adapter.
    ready ??= ensureMemoryOnlyTempStore(database)
      .then(async () => {
        // A verified catalog avoids a write transaction on every cold turn.
        if (await provePreinstalledHealthGeneration(database)) return;
        await database.transaction(ensureHealthContextGeneration);
      })
      .catch(error => {
        ready = undefined;
        throw error;
      });
    await ready;
    trace?.('preparation', 'completed');
  };
  const createRead = (
    cache: Map<string, HealthContextReport>,
    maxEntries?: number,
    calendar?: HealthContextCalendarScope,
    returnCommittedSnapshot = false,
  ): HealthContextReader => {
    const publish = (key: string, report: HealthContextReport) => {
      const snapshot = immutableReportSnapshot(report);
      cache.delete(key);
      cache.set(key, snapshot);
      if (maxEntries !== undefined && cache.size > maxEntries)
        cache.delete(cache.keys().next().value!);
      return snapshot;
    };
    const read: HealthContextReader = async (window, topics, signal, trace) => {
      await prepare(trace);
      if (signal?.aborted) throw new Error('Health context was cancelled.');
      // Snapshot mutable inputs before the shared transaction is queued.
      const prepareMeasurements =
        window.typedHeartRateCategory === undefined &&
        topics.length === 1 &&
        topics[0] === 'measurements';
      if (prepareMeasurements) {
        window = copyWindow(window);
        topics = ['measurements'];
      }
      const key = healthContextReportCacheKey(window, topics);
      const cached = cache.get(key);
      // An uncached measurement skips only the cache probe. Transaction
      // and post-commit generation checks still apply.
      const current =
        cached || !prepareMeasurements
          ? await traceHealthContext(trace, 'generation', () =>
              readHealthContextGeneration(database),
            )
          : undefined;
      if (signal?.aborted) throw new Error('Health context was cancelled.');
      const hit = cached && current && sameGeneration(cached, current);
      reportCacheDecision(
        hit ? 'committed_hit' : cached ? 'generation_miss' : 'new_key',
      );
      if (hit) return cached;
      // Precompute pure calendar bindings outside the shared transaction.
      const preparedCalendar = prepareMeasurements
        ? (() => {
            trace?.('calendar', 'started');
            const days = readHealthContextCalendar(calendar, window);
            const timestampKeys = healthContextCalendarParameter(days);
            trace?.('calendar', 'completed');
            return { days, timestampKeys };
          })()
        : undefined;
      if (signal?.aborted) throw new Error('Health context was cancelled.');
      const [report] = await readCommittedReports(
        database,
        async tx => [
          await readHealthContextReport(
            tx,
            window,
            topics,
            signal,
            trace,
            cache,
            calendar,
            undefined,
            preparedCalendar,
            // Standalone restoration and chart readers keep their raw path.
            'stored-days',
          ),
        ],
        signal,
        trace,
      );
      if (signal?.aborted) throw new Error('Health context was cancelled.');
      const snapshot = publish(key, report!);
      return returnCommittedSnapshot ? snapshot : report!;
    };
    // The tool reuses committed snapshots and digests for freshness checks.
    // Ordinary callers keep their mutable first result above.
    const readTopics: HealthContextTopicReader = async (
      window,
      requested,
      signal,
      trace,
    ) => {
      const topics = [...new Set(requested)];
      if (topics.length < 2 || window.typedHeartRateCategory !== undefined) {
        const reports: HealthContextReport[] = [];
        for (const topic of topics)
          reports.push(await read(window, [topic], signal, trace));
        return reports;
      }
      await prepare(trace);
      if (signal?.aborted) throw new Error('Health context was cancelled.');
      window = copyWindow(window);
      const current = await traceHealthContext(trace, 'generation', () =>
        readHealthContextGeneration(database),
      );
      if (signal?.aborted) throw new Error('Health context was cancelled.');
      const reports = new Map<HealthContextTopic, HealthContextReport>();
      const missing: HealthContextTopic[] = [];
      for (const topic of topics) {
        const cached = cache.get(healthContextReportCacheKey(window, [topic]));
        const hit = cached && sameGeneration(cached, current);
        reportCacheDecision(
          hit ? 'committed_hit' : cached ? 'generation_miss' : 'new_key',
        );
        if (hit) reports.set(topic, cached);
        else missing.push(topic);
      }
      if (!missing.length) return topics.map(topic => reports.get(topic)!);
      const committed = await readCommittedReports(
        database,
        async tx => {
          const fresh = await readHealthContextTopicReports(
            tx,
            window,
            missing,
            signal,
            trace,
            cache,
            calendar,
            undefined,
            undefined,
            // Apply the same per-day proof and raw fallback to the combined pass.
            'stored-days',
          );
          // A deletion can invalidate hits while the transaction waits in the
          // queue. Check them together with the newly calculated reports.
          return topics.map(topic => reports.get(topic) ?? fresh.get(topic)!);
        },
        signal,
        trace,
      );
      if (signal?.aborted) throw new Error('Health context was cancelled.');
      // Retain requested keys together to avoid evicting hits in this turn.
      return topics.map((topic, index) =>
        publish(
          healthContextReportCacheKey(window, [topic]),
          committed[index]!,
        ),
      );
    };
    registerScopedHealthContextReader(read, database, prepare, calendar);
    return registerMovingWindowReader(read, readTopics, database, cache);
  };
  const baseCache = new Map<string, HealthContextReport>();
  const reader = createRead(baseCache, HEALTH_CONTEXT_TOPICS.length);
  registerHealthPatternMeasurementAggregates(
    reader,
    database,
    prepare,
    baseCache,
  );
  committedReaders.set(
    reader,
    createRead(baseCache, HEALTH_CONTEXT_TOPICS.length, undefined, true),
  );
  registerHealthContextReadOwner(reader, database, (cache, calendar) => {
    // Copy only committed bounded entries. Each scoped hit still checks live
    // generations and cancellation; scoped results never flow back to baseCache.
    for (const [key, report] of baseCache)
      if (!cache.has(key)) cache.set(key, report);
    return createRead(cache, undefined, calendar);
  });
  return reader;
}

function copyWindow(window: HealthContextWindow): HealthContextWindow {
  return {
    ...window,
    ...(window.doseHistory ? { doseHistory: { ...window.doseHistory } } : {}),
  };
}

// Only the real reader factory supplies a generation-checked immutable snapshot.
const committedReaders = new WeakMap<
  HealthContextReader,
  HealthContextReader
>();
/** Alias-only consumers can reuse digest/projection work without changing the
 * ordinary reader's fresh mutable return contract or trusting custom readers. */
export function committedHealthContextSnapshotReader(
  read: HealthContextReader,
) {
  return committedReaders.get(read) ?? read;
}
