import type { HealthObservationMonthWindow } from '@orot/storage';
import {
  sourceDeletionDetailsInDispatch,
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
  type LocalSourceDeletionOrigin,
  type RemovedRowFacts,
} from '../storage/localDataClearEvents';
import {
  recordsObservationCategory,
  recordsObservationTime,
  recordsObservationWindowMatch,
} from './recordsObservationChanges';
import { recordsChartImportScope } from './recordsObservationCommits';
export { recordsChartImportScope };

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

const datedHeartProjection = new Set([
  'heart_rate',
  'resting_heart_rate',
  'walking_heart_rate_average',
]);

function knownOutside(
  row: RemovedRowFacts,
  category: string,
  window: HealthObservationMonthWindow,
  projection: 'chart' | 'page',
) {
  const sleep = category === 'sleep';
  if (
    sleep
      ? row.observationKind !== 'other'
      : row.numeric !== true || row.observationKind !== 'measurement'
  )
    return false;
  const effective = recordsObservationTime(row.effectiveAt);
  const start =
    row.startedAt === undefined
      ? effective
      : recordsObservationTime(row.startedAt);
  const end =
    row.endedAt === undefined ? effective : recordsObservationTime(row.endedAt);
  if (!effective || !start || !end || start > effective || end < effective)
    return false;
  const from = recordsObservationTime(window.fromInclusive);
  const to = recordsObservationTime(window.toInclusive);
  if (!from || !to || from > to) return false;
  // HealthKit maps the sample start to effectiveAt, not a second startedAt
  // field. Its stored end is enough to prove the whole interval disjoint.
  // An older explicit interval whose end is missing remains uncertain.
  if (row.endedAt === undefined && start < effective) return false;
  if (end < from || start > to) return true;
  // Preserve the conservative chart withdrawal for intersecting pulse intervals.
  if (projection === 'chart' && datedHeartProjection.has(category))
    return false;
  return !recordsObservationWindowMatch(
    category,
    window,
    projection,
  )([effective, end]);
}

/** Exclude only attested recorded versions outside this inclusive SQL chart
 * window. Unknown timestamps/categories and other metric lanes stay conservative. */
export function healthMetricSourceScope(
  category: string,
  window: HealthObservationMonthWindow,
  projection: 'chart' | 'page' = 'chart',
) {
  return (
    ids: ReadonlySet<string> | undefined,
    origin: LocalSourceDeletionOrigin,
  ) => {
    const details = sourceDeletionDetailsInDispatch();
    const facts = details?.records;
    if (!ids || !facts) return true;
    const dated = origin === 'healthkit' && details.healthKitRemovalOwner;
    return [...ids].some(id => {
      const record = facts.get(id);
      if (!record) return true;
      return [record, ...(record.later ?? [])].some(entry => {
        if (entry.kind !== 'health_observation') return false;
        const related = recordsObservationCategory(entry.concept);
        if (!related) return true;
        return (
          related === category &&
          !(dated && knownOutside(entry, category, window, projection))
        );
      });
    });
  };
}

/** Keep category pages on the same owner/window receipt and coalescing rules
 * as charts. Explicit/legacy withdrawals still invalidate all raw pages. */
export function observeHealthCategoryPages<Category extends string>(input: {
  scopes: ReadonlyMap<Category, ReturnType<typeof recordsChartImportScope>>;
  window: HealthObservationMonthWindow;
  owned: boolean;
  invalidate: () => void;
  refresh: (category: Category, clear?: boolean, read?: boolean) => void;
}) {
  const unsubscribeClear = subscribeLocalDataClear(input.invalidate);
  const unsubscribeDeletion = subscribeLocalSourceDeletion((origin, ids) => {
    if (
      origin !== 'healthkit' ||
      !sourceDeletionDetailsInDispatch()?.healthKitRemovalOwner ||
      !input.owned
    ) {
      input.invalidate();
      return;
    }
    for (const [category, scope] of input.scopes) {
      if (!healthMetricSourceScope(category, input.window, 'page')(ids, origin))
        continue;
      const read = scope.withdraw(origin, () => input.refresh(category, true));
      if (read !== null) input.refresh(category, true, read);
    }
  });
  const stops = [...input.scopes].map(([category, scope]) =>
    scope.subscribe(() => input.refresh(category)),
  );
  return () => {
    unsubscribeClear();
    unsubscribeDeletion();
    for (const stop of stops) stop();
    for (const scope of input.scopes.values()) {
      scope.discard();
      scope.bindRepository(undefined);
    }
  };
}
