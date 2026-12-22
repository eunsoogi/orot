import { useCallback, useEffect, useRef, useState } from 'react';
import type { HealthObservation } from '@orot/domain';
import { appleDerivedHeartRateCategories } from '@orot/storage';
import type {
  HealthObservationCursor,
  HealthObservationPageLoader,
} from '@orot/storage';
import {
  classifyHealthObservation,
  healthRecordPeriodStart,
} from './healthRecordsLibraryModel';
import type { HealthObservationCategory } from './healthRecordsLibraryModel';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';

export const observationCategories: readonly HealthObservationCategory[] = [
  'blood_pressure',
  'heart_rate',
  ...appleDerivedHeartRateCategories,
  'steps',
  'body_mass',
  'workouts',
  'sleep',
  'other',
];
interface CategoryPage {
  readonly retryCursor?: HealthObservationCursor | null;
  readonly records: readonly HealthObservation[];
  readonly cursor: HealthObservationCursor | null;
  readonly loadState: 'loading' | 'ready' | 'failed';
}
const initialPage: CategoryPage = {
  records: [],
  cursor: null,
  loadState: 'loading',
};

/** One read window. Its start stays fixed when the day or timezone changes on screen. */
function monthReference(revision: number) {
  const now = new Date().toISOString();
  const from = healthRecordPeriodStart('month', now)!.toISOString();
  return { revision, now, from };
}

/** Each card reads its own indexed month page; dense types cannot hide sparse ones. */
export function useHealthRecordCategoryPages(
  loadObservations: HealthObservationPageLoader,
  refreshRevision = 0,
) {
  const [pages, setPages] = useState<
    Partial<Record<HealthObservationCategory, CategoryPage>>
  >({});
  const [revision, setRevision] = useState(0);
  const generation = useRef(0);
  const pending = useRef(new Set<HealthObservationCategory>());
  const reference = useRef<ReturnType<typeof monthReference>>(undefined);
  if (reference.current?.revision !== refreshRevision) {
    // Include newly imported measurements through return time, not the original mount time.
    reference.current = monthReference(refreshRevision);
  }
  const { now, from } = reference.current;
  const reload = useCallback(
    async (
      category: HealthObservationCategory,
      after: HealthObservationCursor | null = null,
    ) => {
      if (pending.current.has(category)) return;
      pending.current.add(category);
      const request = generation.current;
      setPages(current => ({
        ...current,
        [category]: {
          ...(current[category] ?? initialPage),
          loadState: 'loading',
          retryCursor: after,
        },
      }));
      try {
        const page = await loadObservations(after, {
          category,
          fromInclusive: from,
          toInclusive: now,
        });
        if (request !== generation.current) return;
        // Injected fixture readers may return mixed records. Production filters in
        // SQL; this guard keeps those records on their own cards as well.
        const records = page.records.filter(
          record => classifyHealthObservation(record) === category,
        );
        setPages(current => ({
          ...current,
          [category]: {
            records: after
              ? [
                  ...new Map(
                    [...(current[category]?.records ?? []), ...records].map(
                      record => [record.id, record],
                    ),
                  ).values(),
                ]
              : records,
            cursor: page.nextCursor,
            loadState: 'ready',
          },
        }));
      } catch {
        if (request === generation.current)
          setPages(current => ({
            ...current,
            [category]: {
              ...(current[category] ?? initialPage),
              loadState: 'failed',
            },
          }));
      } finally {
        if (request === generation.current) {
          pending.current.delete(category);
          setRevision(value => value + 1);
        }
      }
    },
    [loadObservations, from, now],
  );

  useEffect(() => {
    generation.current += 1;
    pending.current.clear();
    // Keep the retained page visible while refreshing after import; failure is not empty.
    for (const category of observationCategories) reload(category);
    return () => {
      generation.current += 1;
    };
  }, [reload]);

  useEffect(() => {
    const invalidate = () => {
      // A deletion invalidates the snapshot and any read begun before the commit.
      generation.current += 1;
      pending.current.clear();
      setPages({});
      for (const category of observationCategories) reload(category);
    };
    const unsubscribeClear = subscribeLocalDataClear(invalidate);
    const unsubscribeDeletion = subscribeLocalSourceDeletion(invalidate);
    return () => {
      unsubscribeClear();
      unsubscribeDeletion();
    };
  }, [reload]);

  return {
    monthWindow: { fromInclusive: from, toInclusive: now },
    read: (category: HealthObservationCategory) =>
      pages[category] ?? initialPage,
    reload,
    revision,
  };
}
