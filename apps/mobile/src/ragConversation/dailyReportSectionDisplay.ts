import { useEffect, useState } from 'react';
import { dailyReportPresentation } from '../aiFeatures/integration/conversationDailyReportText';
import type { DailyReportLookup } from '../storage/dailyReportStorageTypes';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import type { DailyReportSectionDisplay } from './dailyReportSectionLayout';

/** Computed once from the validated saved report when the answer is saved. */
export function dailyReportSectionDisplay(
  saved: Extract<DailyReportLookup, { status: 'saved' }>,
): readonly DailyReportSectionDisplay[] {
  return dailyReportPresentation(saved).sections.map(section => ({
    title: section.title,
    ...(section.list ? { list: true as const } : {}),
    ...(section.evidenceCount ? { evidenceCount: section.evidenceCount } : {}),
  }));
}

/** Saved counts are shown without any read. A committed local-data clear or
 * source deletion (the write path's own notice) hides them for this view. */
export function useSavedCountsVisible(enabled: boolean) {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    if (!enabled) return;
    const hide = () => setVisible(false);
    const unsubscribeClear = subscribeLocalDataClear(hide);
    const unsubscribeSource = subscribeLocalSourceDeletion(hide);
    return () => {
      unsubscribeClear();
      unsubscribeSource();
    };
  }, [enabled]);
  return visible;
}
