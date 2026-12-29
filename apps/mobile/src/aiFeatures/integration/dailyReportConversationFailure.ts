import type { RagConversationOutcome } from '../../ragConversation/outcome';
import type { DailyReportFailureCode } from './dailyReportTypes';

/** Reuse chat recovery categories while preserving consent, source and provider failure boundaries. */
export function dailyReportConversationFailure(
  code: DailyReportFailureCode,
): RagConversationOutcome {
  switch (code) {
    case 'cancelled':
      return { status: 'failure', kind: 'cancelled' };
    case 'budget_exceeded':
      return { status: 'failure', kind: 'budget_exceeded' };
    case 'consent_required':
      return { status: 'failure', kind: 'consent_required' };
    case 'source_unconfirmed_after_dispatch':
      return { status: 'failure', kind: 'daily_report_retry_current' };
    case 'source_stale':
    case 'source_revision_changed':
      return { status: 'failure', kind: 'stale_evidence' };
    case 'provider_output_length':
      return { status: 'failure', kind: 'provider_output_length' };
    case 'provider_refused':
      return { status: 'failure', kind: 'provider_refused' };
    case 'provider_authentication':
    case 'provider_rate_limited':
    case 'provider_response_malformed':
    case 'provider_catalog_refresh_required':
    case 'overseas_transfer_unselected':
      return { status: 'failure', kind: code };
    case 'provider_unavailable':
    case 'timeout':
    case 'partial_stream':
      return { status: 'failure', kind: 'provider_unavailable' };
    case 'malformed_output':
      return { status: 'failure', kind: 'validation_failed' };
    // Successful lookup without usable day/scope evidence is not a database read error.
    case 'source_unavailable':
      return { status: 'failure', kind: 'daily_report_sources_unavailable' };
    case 'source_read_failed':
    case 'report_read_failed':
      return { status: 'failure', kind: 'retrieval_failed' };
    default:
      return { status: 'failure', kind: 'unavailable' };
  }
}
