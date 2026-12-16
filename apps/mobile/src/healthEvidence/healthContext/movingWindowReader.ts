import { compareTimestamps } from '@orot/domain';
import type { SqlDatabase } from '@orot/storage';
import { subscribeLocalDataClear } from '../../storage/localDataClearEvents';
import { dateKey, dayStart } from './calendarDate';
import { validateHealthContextWindow } from './window';
import { sameGeneration } from './generation';
import { unchangedHealthPeriod } from './movingWindowProof';
import type { HealthContextReader } from './reader';
import { healthContextReportCacheKey } from './reportCacheKey';
import {
  registerHealthContextTopicReader,
  type HealthContextTopicReader,
  type MovingHealthPeriod,
} from './topicReader';
import type { HealthContextReport, HealthContextWindow } from './types';

// One notification invalidates every cursor, even on an empty database. No
// subscription holds a reader, a database, a period or a report alive.
let clearToken = {};
subscribeLocalDataClear(() => {
  clearToken = {};
});

interface PreviousRead {
  readonly token: object;
  readonly period: MovingHealthPeriod;
  readonly window: HealthContextWindow;
  readonly checkedThrough: string;
  readonly mutationGeneration: number;
  readonly deletionGeneration: number;
}

function sameCalendar(previous: PreviousRead, next: HealthContextWindow) {
  const { window } = previous;
  if (
    next.fromInclusive !== window.fromInclusive ||
    next.timeZone !== window.timeZone ||
    compareTimestamps(next.toExclusive, previous.checkedThrough) < 0
  )
    return false;
  const { formatter, to } = validateHealthContextWindow(next);
  const date = dateKey(formatter, Date.parse(window.toExclusive));
  // A period ending exactly at midnight has no partial day yet.
  return (
    date === dateKey(formatter, to) &&
    compareTimestamps(
      window.toExclusive,
      new Date(dayStart(date, formatter)).toISOString(),
    ) > 0
  );
}

/** Remember only the last implicit selection. Reports stay in the reader's
 * existing cache, with its own database, eviction and operation lifetime.
 * A proof selects an exact key. It never supplies a report or a freshness
 * decision in place of the normal committed reader. */
export function registerMovingWindowReader(
  read: HealthContextReader,
  readTopics: HealthContextTopicReader,
  database: SqlDatabase,
  cache: Map<string, HealthContextReport>,
) {
  let previous: PreviousRead | undefined;
  let latest: object | undefined;
  return registerHealthContextTopicReader(
    read,
    async (window, topics, signal, trace, period) => {
      if (
        period === undefined ||
        window.typedHeartRateCategory !== undefined ||
        window.doseHistory ||
        window.dataAvailableThrough !==
          (period === 'available' ? window.toExclusive : undefined)
      )
        return readTopics(window, topics, signal, trace);
      if (signal?.aborted) throw new Error('Health context was cancelled.');
      window = { ...window };
      topics = [...new Set(topics)];
      const request = {};
      latest = request;
      const token = clearToken;
      const last = previous;
      const current = () => latest === request && token === clearToken;
      const present = (prior: PreviousRead) =>
        topics.every(topic => {
          const cached = cache.get(
            healthContextReportCacheKey(prior.window, [topic]),
          );
          return cached && sameGeneration(cached, prior);
        });
      if (
        last &&
        last.token === token &&
        last.period === period &&
        last.window.toExclusive !== window.toExclusive &&
        sameCalendar(last, window) &&
        present(last) &&
        (await unchangedHealthPeriod(database, last, window)) &&
        current() &&
        present(last)
      ) {
        if (signal?.aborted) throw new Error('Health context was cancelled.');
        const reports = await readTopics(last.window, topics, signal, trace);
        // A write can land after the proof but before the exact-key read.
        // Recompute at the new end instead of relabeling the older period.
        if (
          current() &&
          reports.every(report => sameGeneration(report, last))
        ) {
          previous = { ...last, checkedThrough: window.toExclusive };
          return reports;
        }
      }
      if (signal?.aborted) throw new Error('Health context was cancelled.');
      if (last && last.token !== clearToken) {
        cache.clear();
      } else if (
        last &&
        compareTimestamps(window.toExclusive, last.checkedThrough) < 0
      ) {
        // A reversed clock can land on the exact original key after a hit.
        for (const topic of topics)
          cache.delete(healthContextReportCacheKey(window, [topic]));
      }
      const reports = await readTopics(window, topics, signal, trace);
      const first = reports[0];
      if (current() && first) {
        previous = {
          token,
          period,
          window,
          checkedThrough: window.toExclusive,
          mutationGeneration: first.mutationGeneration,
          deletionGeneration: first.deletionGeneration,
        };
      }
      return reports;
    },
  );
}
