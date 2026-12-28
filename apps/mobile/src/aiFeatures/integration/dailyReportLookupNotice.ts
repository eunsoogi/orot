import {
  dailyReportMissingOldCopy,
  dailyReportStaleCopy,
} from './dailyReportDisplayCopy';
import type { useDailyReportRoute } from './useDailyReportRoute';

/** Keep a deleted or old missing report distinct from an ordinary missing one. */
export function dailyReportLookupNotice(
  lookup: ReturnType<typeof useDailyReportRoute>['lookup'],
  isToday: boolean,
  hasTodaySelector: boolean,
) {
  // A saved report is shown as saved: no "changed" or "stale" notice.
  if (lookup?.status === 'stale')
    return lookup.sourceStatus === 'deleted'
      ? 'dailyReport.deletedSource'
      : dailyReportStaleCopy(hasTodaySelector);
  return lookup?.status === 'deleted'
    ? 'dailyReport.deleted'
    : !isToday && lookup?.status === 'missing'
      ? dailyReportMissingOldCopy(hasTodaySelector)
      : null;
}
