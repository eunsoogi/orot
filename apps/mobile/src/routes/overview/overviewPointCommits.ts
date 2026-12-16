import type { RecordMap, SqlDatabase } from '@orot/storage';
import { overviewMetricWindow } from './overviewMetricWindow';

type Point = 'steps' | 'bodyMass' | 'bloodPressure';
type Observation = RecordMap['health_observation'];
type Change = { point: Point; at: number; end: number };
type Receive = (changes: readonly Change[]) => void;
type Owner = { database: SqlDatabase; current: () => boolean };
const owners = new WeakMap<object, Owner>();
const readers = new WeakMap<SqlDatabase, Set<Receive>>();

export function bindOverviewPointCommitOwner<T extends object>(
  repository: T,
  database: SqlDatabase,
  current: () => boolean,
): T {
  owners.set(repository, { database, current });
  return repository;
}

/** Instrumentation wraps transaction timing but grants no additional authority. */
export function inheritOverviewPointCommitOwner<T extends object>(
  source: object,
  wrapper: T,
): T {
  const owner = owners.get(source);
  if (owner) owners.set(wrapper, owner);
  return wrapper;
}

function change(row: Observation): Change | undefined {
  if (
    row.observationKind !== 'measurement' ||
    row.value.kind !== 'quantity' ||
    !Number.isFinite(row.value.amount)
  )
    return;
  const concept = row.concept.toLowerCase();
  const point =
    concept === 'step_count' && row.value.unit === 'count'
      ? 'steps'
      : ['body_mass', 'weight'].includes(concept) && row.value.unit === 'kg'
        ? 'bodyMass'
        : row.concept === 'blood pressure systolic' ||
            row.concept === 'blood pressure diastolic'
          ? 'bloodPressure'
          : undefined;
  const at = Date.parse(row.effectiveAt);
  if (!point || !Number.isFinite(at)) return;
  const end = row.endedAt ? Date.parse(row.endedAt) : at;
  return { point, at, end: Number.isFinite(end) ? end : at };
}

export function captureOverviewPointCommit(repository: object) {
  const owner = owners.get(repository);
  if (!owner?.current()) return;
  const changes: Change[] = [];
  return {
    record(row: Observation | null) {
      if (!row) return;
      const entry = change(row);
      if (entry) changes.push(entry);
    },
    publish() {
      if (!changes.length || !owner.current()) return;
      for (const receive of readers.get(owner.database) ?? []) {
        try {
          receive(changes);
        } catch {
          // A presentation subscriber cannot fail a committed import.
        }
      }
    },
  };
}

export function observeOverviewPointCommits(
  owner: SqlDatabase,
  now: Date,
  signal: AbortSignal,
) {
  const from = Date.parse(overviewMetricWindow(now).fromInclusive);
  const dayEnd = new Date(now);
  dayEnd.setHours(24, 0, 0, 0);
  const revisions: Record<Point, number> = {
    steps: 0,
    bodyMass: 0,
    bloodPressure: 0,
  };
  const receive: Receive = changes => {
    const affected = new Set<Point>();
    for (const { point, at, end: intervalEnd } of changes) {
      if (
        at >= dayEnd.getTime() ||
        (at < from && (point !== 'steps' || intervalEnd <= from))
      )
        continue;
      affected.add(point);
    }
    for (const point of affected) revisions[point]++;
  };
  const subscribers = readers.get(owner) ?? new Set<Receive>();
  subscribers.add(receive);
  readers.set(owner, subscribers);
  function end() {
    subscribers.delete(receive);
    if (!subscribers.size && readers.get(owner) === subscribers)
      readers.delete(owner);
    signal.removeEventListener('abort', end);
  }
  if (signal.aborted) end();
  else signal.addEventListener('abort', end, { once: true });
  return { revision: (point: Point) => revisions[point], end };
}

export type OverviewPointCommitReceipt = ReturnType<
  typeof observeOverviewPointCommits
>;
