import {
  providerDiagnostic,
  reportProviderException,
} from '../../providers/diagnostics';
import type { Outcome } from '../../providers/diagnosticTypes';
import type { DailyReportFailureCode } from './dailyReportTypes';

/** Keep native diagnostics coarse; stage tokens carry the boundary, never exception text. */
export function reportFailureOutcome(code: DailyReportFailureCode): Outcome {
  switch (code) {
    case 'cancelled':
      return 'cancelled';
    case 'provider_unavailable':
    case 'partial_stream':
    case 'timeout':
      return 'provider_unavailable';
    case 'budget_exceeded':
      return 'budget_exceeded';
    case 'consent_required':
      return 'consent_required';
    case 'source_revision_changed':
    case 'source_stale':
    case 'source_unconfirmed_after_dispatch':
      return 'stale_evidence';
    case 'malformed_output':
      return 'invalid_output';
    default:
      return 'other';
  }
}

/** Preserve the adapter's closed refusal or capability reason behind the
 * existing coarse Daily failure UI without leaking provider text. */
export function reportDailyProviderFailure(error: unknown) {
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error.code === 'safety_refusal' ||
      error.code === 'unsupported_capability' ||
      error.code === 'provider_unavailable')
  ) {
    providerDiagnostic('daily_report', 'provider_error', error.code);
  } else reportProviderException('daily_report', error);
}
