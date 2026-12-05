import { useEffect, useState } from 'react';
import { dailyReportPresentation } from '../aiFeatures/integration/conversationDailyReportText';
import type { DailyReportLookup } from '../storage/dailyReportStorageTypes';
import {
  subscribeLocalDataClear,
  sourceDeletionDetailsInDispatch,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import {
  maxSourceRecordIds,
  type DailyReportSectionDisplay,
} from './dailyReportSectionLayout';

/** Computed once from the validated saved report when the answer is saved. */
export function dailyReportSectionDisplay(
  saved: Extract<DailyReportLookup, { status: 'saved' }>,
): readonly DailyReportSectionDisplay[] {
  const recordIds: string[][] = [];
  const sections = dailyReportPresentation(saved, sources =>
    recordIds.push([...new Set(sources.map(ref => ref.recordId))]),
  ).sections;
  return sections.map((section, index) => {
    const ids = recordIds[index] ?? [];
    return {
      title: section.title,
      ...(section.list ? { list: true as const } : {}),
      ...(section.evidenceCount
        ? {
            evidenceCount: section.evidenceCount,
            ...(ids.length && ids.length <= maxSourceRecordIds
              ? { sourceRecordIds: ids }
              : {}),
          }
        : {}),
    };
  });
}

/** Saved counts are shown without any read. The write path's own notices
 * hide them: a local-data clear or a deletion without record IDs hides every
 * count; a deletion naming its removed records (HealthKit IDs, or a local
 * source's `sourceRecordIds`) hides only sections whose saved sources it
 * names (or that kept no IDs). */
export function useSavedCountVisibility(enabled: boolean) {
  const [hidden, setHidden] = useState<{
    all: boolean;
    ids: ReadonlySet<string>;
  }>({ all: false, ids: new Set() });
  useEffect(() => {
    if (!enabled) return;
    const hideAll = () => setHidden(value => ({ ...value, all: true }));
    const unsubscribeClear = subscribeLocalDataClear(hideAll);
    const unsubscribeSource = subscribeLocalSourceDeletion((_origin, named) => {
      // A local source deletion names what it removed in the details; an
      // empty set there means nothing committed, so the counts stay.
      const ids = named?.size
        ? named
        : sourceDeletionDetailsInDispatch()?.sourceRecordIds;
      if (!ids) hideAll();
      else if (!ids.size) return;
      else
        setHidden(value => ({
          ...value,
          ids: new Set([...value.ids, ...ids]),
        }));
    });
    return () => {
      unsubscribeClear();
      unsubscribeSource();
    };
  }, [enabled]);
  return (section: DailyReportSectionDisplay) =>
    !hidden.all &&
    (!hidden.ids.size ||
      (section.sourceRecordIds !== undefined &&
        !section.sourceRecordIds.some(id => hidden.ids.has(id))));
}
