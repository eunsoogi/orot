import type { useDailyReportRoute } from './useDailyReportRoute';

/** Keep a deleted or old missing report distinct from an ordinary missing one. */
export function dailyReportLookupNotice(
  lookup: ReturnType<typeof useDailyReportRoute>['lookup'],
  _revisionChanged: boolean,
  isToday: boolean,
) {
  // A saved report is shown as saved: no "changed" or "stale" notice.
  if (lookup?.status === 'stale')
    return lookup.sourceStatus === 'deleted'
      ? 'dailyReport.deletedSource'
      : 'dailyReport.stale';
  return lookup?.status === 'deleted'
    ? 'dailyReport.deleted'
    : !isToday && lookup?.status === 'missing'
      ? 'dailyReport.missingOld'
      : null;
}
