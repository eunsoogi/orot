import type { TranslationKey } from '../../i18n';
import type { DailyRecordPresence } from '../../aiFeatures/integration/dailyReportOverviewEligibility';
import type { OverviewDailyReportState } from './readOverviewDailyReport';

/** Only a confirmed failed generation overrides the saved-head read failure copy. */
export function dailyOverviewStatusMessage(
  read: OverviewDailyReportState,
): TranslationKey | undefined {
  if (read.status === 'error' && read.failure === 'generation')
    return 'dailyReport.overview.generationFailed';
}

/** Why a day without a saved summary cannot be analyzed yet. Undefined when it
 * can be, or when the records could not be checked. */
export function dailyMissingRecordsMessage(
  read: OverviewDailyReportState,
  records: DailyRecordPresence | undefined,
): TranslationKey | undefined {
  if (read.status !== 'empty') return undefined;
  if (records === 'none') return 'dailyReport.overview.noRecords';
  if (records === 'other-day') return 'dailyReport.overview.noRecordsToday';
}
