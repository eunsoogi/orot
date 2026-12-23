import {
  type MultiAgentRunResult,
  type MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import {
  providerDiagnostic,
  readProviderDiagnosticsBridge,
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
    // The no-progress limit ended a reply that no longer moved forward.
    case 'provider_answer_stalled':
      return 'timeout';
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
  | 'provider_wait'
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

type NativeDenial = NonNullable<
  MultiAgentWorkflowOptions['onNativeToolDenial']
>;
const dailyNativeDenialTokens = {
  reply_shape: 'daily_native_tool_reply_shape',
  ambiguous_calls: 'daily_native_tool_ambiguous_calls',
  missing_identity: 'daily_native_tool_missing_identity',
  not_available: 'daily_native_tool_not_available',
  arguments_rejected: 'daily_native_tool_arguments_rejected',
  source_denied: 'daily_native_tool_source_denied',
  identity_reused: 'daily_native_tool_identity_reused',
  message_invalid: 'daily_native_tool_message_invalid',
} satisfies Record<Parameters<NativeDenial>[0], string>;
export function dailyNativeToolDenialObserver(): NativeDenial | undefined {
  const bridge = readProviderDiagnosticsBridge();
  if (!bridge) return;
  return outcome => {
    if (Object.hasOwn(dailyNativeDenialTokens, outcome))
      bridge.report(
        'daily_report',
        'validation',
        dailyNativeDenialTokens[outcome],
      );
  };
}

export function dailyGraphFailure(
  result: MultiAgentRunResult<unknown> | undefined,
): DailyReportFailureCode {
  if (!result) return 'cancelled';
  switch (result.status) {
    case 'cancelled':
      return 'cancelled';
    case 'consent_required':
      return 'consent_required';
    case 'budget_exceeded':
      return 'budget_exceeded';
    case 'stale_evidence':
      return 'source_unconfirmed_after_dispatch';
    case 'invalid_output':
    case 'needs_clarification':
      return 'malformed_output';
    case 'unavailable': {
      switch (result.providerErrorCode) {
        case 'rate_limited':
          return 'provider_rate_limited';
        case 'safety_refusal':
          return 'provider_refused';
        case 'output_length_limit':
          return 'provider_output_length';
        case 'response_stalled':
          return 'provider_answer_stalled';
        case 'context_limit':
        case 'report_context_limit':
          return 'budget_exceeded';
        default:
          return result.partialStream
            ? 'partial_stream'
            : 'provider_unavailable';
      }
    }
    default:
      return 'provider_unavailable';
  }
}
