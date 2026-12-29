import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  observeHealthCategoryPages,
  recordsChartImportScope,
} from './observeHealthMetricSources';
import type { OwnedHealthObservationPageLoader } from './healthObservationLibrary';
import { deviceTimeZone } from '../i18n/civilTime';
import {
  recordsObservationOwner,
  type RecordsObservationOwner,
} from './recordsObservationChanges';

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
  readonly owner?: RecordsObservationOwner;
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
  const timeZone = deviceTimeZone();
  const from = healthRecordPeriodStart('month', now, timeZone)!.toISOString();
  return { revision, now, from, timeZone };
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
  const pending = useRef(
    new Map<HealthObservationCategory, { withdrawn: boolean }>(),
  );
  const queued = useRef(new Set<HealthObservationCategory>());
  const reference = useRef<ReturnType<typeof monthReference>>(undefined);
  if (reference.current?.revision !== refreshRevision) {
    // Include newly imported measurements through return time, not the original mount time.
    reference.current = monthReference(refreshRevision);
  }
  const { now, from, timeZone } = reference.current;
  const scopes = useMemo(
    () =>
      new Map(
        observationCategories.map(category => [
          category,
          recordsChartImportScope(
            category,
            { fromInclusive: from, toInclusive: now },
            'page',
          ),
        ]),
      ),
    [from, now],
  );
  const readOwnedPage = (loadObservations as OwnedHealthObservationPageLoader)
    .readOwnedPage;
  const reload = useCallback(
    async function readCategory(
      category: HealthObservationCategory,
      after: HealthObservationCursor | null = null,
    ) {
      if (pending.current.has(category)) return;
      const ticket = { withdrawn: false };
      pending.current.set(category, ticket);
      const request = generation.current;
      const scope = scopes.get(category)!;
      const expected = scope.take();
      const owns = () =>
        request === generation.current &&
        pending.current.get(category) === ticket;
      let loadedOwner: RecordsObservationOwner | undefined;
      const accepted = () =>
        request === generation.current &&
        !ticket.withdrawn &&
        loadedOwner?.current() !== false &&
        scope.mayDispatch(expected);
      const requestCurrent = () => owns() && accepted();
      if (!expected)
        setPages(current => ({
          ...current,
          [category]: {
            ...(current[category] ?? initialPage),
            loadState: 'loading',
            retryCursor: after,
          },
        }));
      try {
        const filter = { category, fromInclusive: from, toInclusive: now };
        const page = await (readOwnedPage
          ? readOwnedPage(after, filter, {
              protectedCommit: expected !== undefined,
              admit: repository => {
                if (
                  !owns() ||
                  ticket.withdrawn ||
                  !scope.bindRepository(repository, expected)
                )
                  return false;
                loadedOwner = recordsObservationOwner(repository);
                return requestCurrent();
              },
            })
          : loadObservations(after, filter));
        if (!requestCurrent() || queued.current.has(category)) return;
        // Injected fixture readers may return mixed records. Production filters in
        // SQL; this guard keeps those records on their own cards as well.
        const records = page.records.filter(
          record => classifyHealthObservation(record) === category,
        );
        setPages(current =>
          accepted()
            ? {
                ...current,
                [category]: {
                  owner: loadedOwner,
                  records:
                    after && current[category]?.owner === loadedOwner
                      ? [
                          ...new Map(
                            [
                              ...(current[category]?.records ?? []),
                              ...records,
                            ].map(record => [record.id, record]),
                          ).values(),
                        ]
                      : records,
                  cursor: page.nextCursor,
                  loadState: 'ready',
                },
              }
            : current,
        );
      } catch {
        if (requestCurrent() && !queued.current.has(category))
          setPages(current => ({
            ...current,
            [category]: {
              ...(current[category] ?? initialPage),
              loadState: 'failed',
            },
          }));
      } finally {
        if (owns()) {
          pending.current.delete(category);
          // A commit racing the open page drains exactly one owner-bound
          // reread, not a second concurrent query or a stale publication.
          if (queued.current.delete(category)) readCategory(category);
          else setRevision(value => value + 1);
        }
      }
    },
    [loadObservations, readOwnedPage, from, now, scopes],
  );

  useEffect(() => {
    generation.current += 1;
    pending.current.clear();
    queued.current.clear();
    // Keep the retained page visible while refreshing after import; failure is not empty.
    const refresh = (
      category: HealthObservationCategory,
      clear = false,
      read = true,
    ) => {
      if (clear) {
        setPages(current => ({ ...current, [category]: undefined }));
        const request = pending.current.get(category);
        if (request) request.withdrawn = true;
      }
      if (!read) {
        queued.current.delete(category);
        return;
      }
      if (pending.current.has(category)) queued.current.add(category);
      else reload(category);
    };
    const invalidate = () => {
      // Existing explicit clear/deletion invalidates every snapshot and any
      // older read. A scoped HealthKit commit instead updates only its page.
      generation.current += 1;
      pending.current.clear();
      queued.current.clear();
      for (const scope of scopes.values()) scope.discard();
      setPages({});
      for (const category of observationCategories) reload(category);
    };
    const stop = observeHealthCategoryPages({
      scopes,
      window: { fromInclusive: from, toInclusive: now },
      owned: readOwnedPage !== undefined,
      invalidate,
      refresh,
    });
    for (const category of observationCategories) reload(category);
    return () => {
      generation.current += 1;
      stop();
    };
  }, [reload, readOwnedPage, scopes, from, now]);

  return {
    monthWindow: { fromInclusive: from, toInclusive: now },
    /** The timezone whose midnight opens `monthWindow`. */
    monthTimeZone: timeZone,
    read: (category: HealthObservationCategory) =>
      (pages[category]?.owner?.current() !== false
        ? pages[category]
        : undefined) ?? initialPage,
    reload,
    revision,
  };
}
