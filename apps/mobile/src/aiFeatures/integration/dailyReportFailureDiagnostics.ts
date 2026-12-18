import { isNativeModelSafetyRefusal } from '@orot/agent-runtime';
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
    case 'provider_refused':
      return 'safety_refusal';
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

/** Optional diagnostics must never turn an authentic refusal into a different outcome. */
function reportDailyRefusal(stage: 'provider_error' | 'workflow') {
  try {
    providerDiagnostic('daily_report', stage, 'safety_refusal');
  } catch {
    // The invocation has already refused; the optional sink does not own its outcome.
  }
}

/** Keep existing workflow reporting for all other faults. */
export function reportDailyWorkflowFailure(code: DailyReportFailureCode) {
  if (code === 'provider_refused') return reportDailyRefusal('workflow');
  providerDiagnostic('daily_report', 'workflow', reportFailureOutcome(code));
}

/** Report closed provider failure tokens; only a trusted typed refusal is terminal here. */
export function reportDailyProviderFailure(error: unknown) {
  if (isNativeModelSafetyRefusal(error)) {
    reportDailyRefusal('provider_error');
    return 'provider_refused' as const;
  }
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error.code === 'unsupported_capability' ||
      error.code === 'provider_unavailable')
  ) {
    providerDiagnostic('daily_report', 'provider_error', error.code);
  } else reportProviderException('daily_report', error);
}

/** Distinguish application admission, a later same-owner request rejected
 * by the app budget, and a typed provider context rejection. No input, provider
 * exception text or per-user/account identifiers go to the diagnostic sink. */
export function reportDailyBudgetFailure(
  boundary: 'admission' | 'continuation' | 'provider_context',
) {
  try {
    providerDiagnostic(
      'daily_report',
      boundary === 'provider_context' ? 'provider_error' : 'preflight_context',
      boundary === 'continuation' ? 'budget_exhausted' : 'budget_exceeded',
    );
  } catch {
    // The bounded workflow result does not belong to the optional sink.
  }
  return { status: 'failed', code: 'budget_exceeded' } as const;
}
