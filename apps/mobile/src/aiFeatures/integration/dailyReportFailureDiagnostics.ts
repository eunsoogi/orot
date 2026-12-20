import {
  isOutputLengthLimited,
  isNativeModelRateLimited,
  isNativeModelSafetyRefusal,
} from '@orot/agent-runtime';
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
    case 'provider_rate_limited':
      return 'rate_limited';
    case 'provider_unavailable':
    case 'provider_catalog_refresh_required':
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
    case 'provider_output_length':
    case 'malformed_output':
      return 'invalid_output';
    default:
      return 'other';
  }
}

type DailyModelDiagnosticStage =
  | 'selection'
  | 'data'
  | 'persistence'
  | 'provider_error'
  | 'validation'
  | 'workflow'
  | 'preflight_context';

/** This observer is synchronous and best-effort. Neither dispatch, its
 * authorization nor a terminal report result can depend on the optional sink. */
export function reportDailyModelDiagnostic(
  stage: DailyModelDiagnosticStage,
  outcome: Outcome,
) {
  try {
    providerDiagnostic('daily_report', stage, outcome);
  } catch {
    // Preserve the exact workflow result even when the observer is unavailable.
  }
}

export function reportDailyWorkflowFailure(code: DailyReportFailureCode) {
  reportDailyModelDiagnostic('workflow', reportFailureOutcome(code));
}

/** Preserve trusted provider terminal failures without including their payloads. */
export function reportDailyProviderFailure(error: unknown) {
  if (isOutputLengthLimited(error)) {
    reportDailyModelDiagnostic('provider_error', 'invalid_output');
    return 'provider_output_length' as const;
  }
  if (isNativeModelSafetyRefusal(error)) {
    reportDailyModelDiagnostic('provider_error', 'safety_refusal');
    return 'provider_refused' as const;
  }
  if (isNativeModelRateLimited(error)) {
    reportDailyModelDiagnostic('provider_error', 'rate_limited');
    return 'provider_rate_limited' as const;
  }
  try {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error.code === 'unsupported_capability' ||
        error.code === 'provider_unavailable')
    ) {
      reportDailyModelDiagnostic('provider_error', error.code);
    } else reportProviderException('daily_report', error);
  } catch {
    // Classifying an unfamiliar error is optional, too. It cannot replace it.
  }
}

/** Distinguish app admission, later app budget, and typed provider context.
 * Only fixed stage and outcome tokens reach the best-effort observer. */
export function reportDailyBudgetFailure(
  boundary: 'admission' | 'continuation' | 'provider_context',
) {
  reportDailyModelDiagnostic(
    boundary === 'provider_context' ? 'provider_error' : 'preflight_context',
    boundary === 'continuation' ? 'budget_exhausted' : 'budget_exceeded',
  );
  return { status: 'failed', code: 'budget_exceeded' } as const;
}

/** Internal metadata admission is distinct from actual provider failure. */
export function reportDailyOutputUnavailable(
  errorCode: 'credential_unavailable' | 'provider_catalog_refresh_required',
) {
  reportDailyModelDiagnostic('workflow', 'provider_unavailable');
  return {
    status: 'failed' as const,
    code:
      errorCode === 'credential_unavailable'
        ? 'provider_unavailable'
        : errorCode,
  } as const;
}
