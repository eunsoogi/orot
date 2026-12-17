import { overviewMetricWindow } from './overviewMetricWindow';
import type { SqlDatabase } from '@orot/storage';

export type CommittedSleepInterval = Readonly<{ start: number; end: number }>;
export type PublishOverviewSleepCommit = (
  changed: readonly CommittedSleepInterval[],
) => void;
const listeners = new WeakMap<SqlDatabase, Set<PublishOverviewSleepCommit>>();

export function observeOverviewSleepCommits(
  owner: SqlDatabase,
  receive: PublishOverviewSleepCommit,
) {
  const subscriptions =
    listeners.get(owner) ?? new Set<PublishOverviewSleepCommit>();
  subscriptions.add(receive);
  listeners.set(owner, subscriptions);
  return () => {
    subscriptions.delete(receive);
    if (!subscriptions.size) listeners.delete(owner);
  };
}

/** Open no database. The writer's exact already adopted owner must survive
 * both capture and the real protected transaction commit. */
export function captureOverviewSleepCommit(
  current: () => SqlDatabase | undefined,
): PublishOverviewSleepCommit | undefined {
  const captured = current();
  if (!captured) return;
  return changed => {
    if (!changed.length || current() !== captured) return;
    for (const receive of listeners.get(captured) ?? []) {
      try {
        receive(changed);
      } catch {
        // A read observer failure cannot alter a completed import.
      }
    }
  };
}

export type OverviewSleepCommitReceipt = ReturnType<
  typeof observeOverviewSleepProjection
>;

/** One selected chart's existing civil window, never an owner-global writer epoch.
 * Subscribe before the SQLite snapshot to avoid losing a commit during publication. */
export function observeOverviewSleepProjection(
  owner: SqlDatabase,
  now: Date,
  signal: AbortSignal,
) {
  const from = Date.parse(overviewMetricWindow(now).fromInclusive);
  const night = new Date(now);
  night.setHours(24, 0, 0, 0);
  const endOfDay = night.getTime();
  let revision = 0;
  const future = new Set<number>();
  let live = !signal.aborted;
  const stop = observeOverviewSleepCommits(owner, intervals => {
    const at = Date.now();
    let eligible = false;
    for (const row of intervals) {
      if (row.end <= from || row.start >= endOfDay) continue;
      if (row.start < at) eligible = true;
      else future.add(row.start);
    }
    if (eligible) revision += 1;
  });
  function end() {
    live = false;
    stop();
    future.clear();
    signal.removeEventListener('abort', end);
  }
  if (live) signal.addEventListener('abort', end, { once: true });
  else end();
  return {
    revision(at: number) {
      if (!live) return 0;
      let newlyEligible = false;
      for (const date of future) {
        if (date >= at) continue;
        future.delete(date);
        newlyEligible = true;
      }
      if (newlyEligible) revision += 1;
      return revision;
    },
    end,
  };
}
