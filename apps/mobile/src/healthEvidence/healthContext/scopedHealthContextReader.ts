import type { SqlDatabase } from '@orot/storage';
import type { ScopedHealthRun } from './scopedHealthRun';
import type { HealthContextReader } from './reader';
import { HEALTH_CONTEXT_TOPICS, type HealthContextReport } from './types';
import type { HealthContextTrace } from './trace';
import type { HealthContextTopicReader } from './topicReader';
import type { HealthContextCalendarScope } from './calendarReadScope';
import { registerMovingWindowReader } from './movingWindowReader';
import { healthContextReportCacheKey } from './reportCacheKey';
import { scopedHealthLiveProof } from './scopedHealthLiveProof';
import { scopedHealthReportReceipt } from './scopedHealthReportReceipt';
import { readScopedHealthContextStock } from './readScopedHealthContextStock';
type ScopedFactory = (run?: ScopedHealthRun) => HealthContextReader | undefined;
const readers = new WeakMap<HealthContextReader, ScopedFactory>();
const disposals = new WeakMap<HealthContextReader, () => void>();
export const scopedHealthContextReader = (
  read: HealthContextReader,
  run?: ScopedHealthRun,
) => readers.get(read)?.(run);
export function registerScopedHealthContextReaderAlias(
  read: HealthContextReader,
  factory: ScopedFactory,
) {
  readers.set(read, factory);
}
export function disposeScopedHealthContextReader(read: HealthContextReader) {
  disposals.get(read)?.();
}

/** Same stock owner, exact per-topic receipt and original event witness.
 * Stock callers without a current report run retain the existing contract. */
export function registerScopedHealthContextReader(
  read: HealthContextReader,
  database: SqlDatabase,
  prepare: (trace?: HealthContextTrace) => Promise<void>,
  calendar?: HealthContextCalendarScope,
) {
  let active = true;
  const byRun = new WeakMap<ScopedHealthRun, HealthContextReader>();
  const caches = new Set<Map<string, HealthContextReport>>();
  let ordinary: HealthContextReader | undefined;
  const factory: ScopedFactory = run => {
    if (!active || (run && !run.current())) return;
    if (run) {
      const prior = byRun.get(run);
      if (prior) return prior;
      const next = make(run);
      byRun.set(run, next);
      return next;
    }
    return (ordinary ??= make());
  };
  readers.set(read, factory);
  disposals.set(read, () => {
    active = false;
    caches.forEach(cache => cache.clear());
    caches.clear();
  });
  return read;

  function make(run?: ScopedHealthRun): HealthContextReader {
    const cache = new Map<string, HealthContextReport>();
    caches.add(cache);
    run?.own(() => {
      cache.clear();
      caches.delete(cache);
    });
    const current = () =>
      active && readers.get(read) === factory && (!run || run.current());
    const together: HealthContextTopicReader = (
      window,
      topics,
      signal,
      trace,
      moving,
    ) =>
      readScopedHealthContextStock(
        { read, database, prepare, calendar, run, current },
        window,
        topics,
        signal,
        trace,
        moving,
      ).then(reports => {
        // A normal strict reader is preserved when positive native scope
        // evidence is unavailable, but cannot certify an erased live claim.
        if (
          run &&
          reports.some(report => scopedHealthLiveProof(report)?.run !== run)
        )
          run.trackRead(undefined);
        if (
          current() &&
          reports.every(
            report => scopedHealthReportReceipt(report) !== undefined,
          )
        )
          for (const [index, topic] of [...new Set(topics)].entries()) {
            const report = reports[index]!;
            const key = healthContextReportCacheKey(report.window, [topic]);
            cache.delete(key);
            cache.set(key, report);
            if (cache.size > HEALTH_CONTEXT_TOPICS.length)
              cache.delete(cache.keys().next().value!);
          }
        return reports;
      });
    const scoped: HealthContextReader = async (
      window,
      topics,
      signal,
      trace,
    ) => {
      if (topics.length !== 1) return read(window, topics, signal, trace);
      return (await together(window, topics, signal, trace))[0]!;
    };
    return registerMovingWindowReader(scoped, together, database, cache);
  }
}
