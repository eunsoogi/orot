import { dailyReportStaleCopy } from './dailyReportDisplayCopy';
import { t } from '../../i18n';
import type { DailyReportFailureCode } from './dailyReportTypes';

/** Maps closed stage codes to local guidance without treating every failure as missing records. */
export function dailyReportFailureMessage(
  code: DailyReportFailureCode,
  hasSavedReport: boolean,
  hasTodaySelector = false,
) {
  switch (code) {
    case 'source_read_failed':
      return t('dailyReport.failure.sourceRead');
    case 'source_unavailable':
      return t('dailyReport.failure.sourceUnavailable');
    case 'report_read_failed':
      return t('dailyReport.lookupError');
    case 'day_changed':
    case 'not_today':
      return t('dailyReport.failure.dayChanged');
    case 'provider_output_length':
      return t('ragConversation.failureOutputLength');
    case 'provider_authentication':
      return t('ragConversation.failureAuthentication');
    case 'provider_rate_limited':
      return t('ragConversation.failureRateLimited');
    case 'provider_response_malformed':
      return t('ragConversation.failureProviderResponseMalformed');
    case 'provider_refused':
      return t('ragConversation.failureProviderRefused');
    case 'provider_catalog_refresh_required':
      return t('ragConversation.failureProviderCatalogRefresh');
    case 'provider_unavailable':
    case 'partial_stream':
    case 'timeout':
      return t('dailyReport.failure.provider');
    case 'budget_exceeded':
      return t('dailyReport.failure.contextBudget');
    case 'consent_required':
    case 'overseas_transfer_unselected':
      return t('dailyReport.failure.consent');
    case 'malformed_output':
      return t('dailyReport.failure.validation');
    case 'persistence_failed':
      return t(
        hasSavedReport
          ? 'dailyReport.failure.persistencePrevious'
          : 'dailyReport.failure.persistence',
      );
    case 'cancelled':
      return t('dailyReport.cancelled');
    case 'source_stale':
      return t(dailyReportStaleCopy(hasTodaySelector));
    case 'source_unconfirmed_after_dispatch':
      return t('dailyReport.failure.retryCurrent');
    case 'source_revision_changed':
      return t('dailyReport.sourceError');
    default:
      return t('dailyReport.failure');
  }
}
