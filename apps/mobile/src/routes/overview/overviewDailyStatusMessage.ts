import { dailyReportStaleCopy } from '../../aiFeatures/integration/dailyReportDisplayCopy';
import type { TranslationKey } from '../../i18n';
import type { DailyRecordPresence } from '../../aiFeatures/integration/dailyReportOverviewEligibility';
import type { OverviewDailyReportState } from './readOverviewDailyReport';

/** Only a confirmed failed generation overrides the saved-head read failure copy. */
export function dailyOverviewStatusMessage(
  read: OverviewDailyReportState,
): TranslationKey | undefined {
  if (read.status === 'unavailable') return dailyReportStaleCopy(false);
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

/** One display projection for this card; a verified unavailable saved body is not a read failure. */
export function dailyOverviewDisplay(
  read: OverviewDailyReportState,
  records: DailyRecordPresence | undefined,
) {
  const status =
    read.status === 'saved'
      ? 'error'
      : read.status === 'unavailable'
        ? 'empty'
        : read.status;
  return {
    status,
    missing: dailyMissingRecordsMessage(read, records),
    message: dailyOverviewStatusMessage(read),
    regeneration: read.status === 'unavailable' ? read.value : undefined,
  };
}
