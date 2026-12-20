import { TimestampSchema } from '@orot/domain';
import {
  localQueryTimestampKey,
  type HealthObservationMonthWindow,
} from '@orot/storage';
import {
  sourceDeletionDetailsInDispatch,
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
  type LocalSourceDeletionOrigin,
  type RemovedRowFacts,
} from '../storage/localDataClearEvents';
export { recordsChartImportScope } from './recordsObservationCommits';

/** Observe durable source changes, not app foreground / screen appearance. */
export function observeHealthMetricSources(input: {
  clear: () => void;
  remove: (read?: boolean) => void;
  affects: (
    ids: ReadonlySet<string> | undefined,
    origin: LocalSourceDeletionOrigin,
  ) => boolean;
  withdraw: (
    origin: LocalSourceDeletionOrigin,
    reload: () => void,
  ) => boolean | null;
  discard: () => void;
  committed?: () => () => void;
}) {
  const clear = subscribeLocalDataClear(() => {
    input.discard();
    input.clear();
  });
  const remove = subscribeLocalSourceDeletion((origin, ids) => {
    if (!input.affects(ids, origin)) return;
    const read = input.withdraw(origin, () => input.remove(true));
    if (read !== null) input.remove(read);
  });
  const stopCommit = input.committed?.();
  return () => {
    input.discard();
    stopCommit?.();
    clear();
    remove();
  };
}

const directCategory = new Map<string, string>([
  ['heart_rate', 'heart_rate'],
  ['resting_heart_rate', 'resting_heart_rate'],
  ['walking_heart_rate_average', 'walking_heart_rate_average'],
  ['step_count', 'steps'],
  ['body_mass', 'body_mass'],
  ['workout_duration', 'workouts'],
  ['HKCategoryTypeIdentifierSleepAnalysis', 'sleep'],
]);

const datedHeartProjection = new Set([
  'heart_rate',
  'resting_heart_rate',
  'walking_heart_rate_average',
]);

function chartClock(value: unknown) {
  const parsed = TimestampSchema.safeParse(value);
  if (!parsed.success || !Number.isFinite(Date.parse(parsed.data))) return;
  return localQueryTimestampKey(parsed.data);
}

function knownOutside(
  row: RemovedRowFacts,
  from: string | undefined,
  to: string | undefined,
) {
  if (
    !from ||
    !to ||
    from > to ||
    row.numeric !== true ||
    row.observationKind !== 'measurement'
  )
    return false;
  const effective = chartClock(row.effectiveAt);
  const start =
    row.startedAt === undefined ? effective : chartClock(row.startedAt);
  const end = row.endedAt === undefined ? effective : chartClock(row.endedAt);
  if (!effective || !start || !end || start > effective || end < effective)
    return false;
  if (
    (row.startedAt === undefined && end > effective) ||
    (row.endedAt === undefined && start < effective)
  )
    return false;
  return end < from || start > to;
}

/** Exclude only attested recorded versions outside this inclusive SQL chart
 * window. Unknown timestamps/categories and other metric lanes stay conservative. */
export function healthMetricSourceScope(
  category: string,
  window: HealthObservationMonthWindow,
) {
  const from = chartClock(window.fromInclusive);
  const to = chartClock(window.toInclusive);
  return (
    ids: ReadonlySet<string> | undefined,
    origin: LocalSourceDeletionOrigin,
  ) => {
    const details = sourceDeletionDetailsInDispatch();
    const facts = details?.records;
    if (!ids || !facts) return true;
    const dated =
      origin === 'healthkit' &&
      details.healthKitRemovalOwner &&
      datedHeartProjection.has(category);
    return [...ids].some(id => {
      const record = facts.get(id);
      if (!record) return true;
      return [record, ...(record.later ?? [])].some(entry => {
        if (entry.kind !== 'health_observation') return false;
        const related = entry.concept && directCategory.get(entry.concept);
        if (!related) return true;
        return (
          related === category && !(dated && knownOutside(entry, from, to))
        );
      });
    });
  };
}
