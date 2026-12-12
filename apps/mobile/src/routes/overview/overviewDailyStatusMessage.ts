import type { TranslationKey } from '../../i18n';
import type { OverviewDailyReportState } from './readOverviewDailyReport';

/** Only a confirmed failed generation overrides the saved-head read failure copy. */
export function dailyOverviewStatusMessage(
  read: OverviewDailyReportState,
  busy: boolean,
): TranslationKey | undefined {
  if (busy) return 'dailyReport.overview.runningBody';
  if (read.status === 'error' && read.failure === 'generation')
    return 'dailyReport.overview.generationFailed';
}
