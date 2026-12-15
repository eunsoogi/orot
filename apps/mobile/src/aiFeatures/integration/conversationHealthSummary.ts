import type { createHealthSummaryService } from './healthSummaryService';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import type { RagConversationOutcome } from '../../ragConversation/outcome';
import type { HealthSummaryRequest } from '../../ragConversation/healthSummary';
import { AiProviderSelectionError } from './provider';
import { createHealthSummaryDiagnostic } from './healthSummaryDiagnostic';
import { t } from '../../i18n';

/** The turn stores only a reference; the authoritative summary owns its evidence and save state. */
export function createConversationHealthSummary(
  service: ReturnType<typeof createHealthSummaryService>,
) {
  return async (
    request: HealthSummaryRequest,
    signal: AbortSignal,
    observer?: RagConversationObserver,
  ): Promise<RagConversationOutcome> => {
    const diagnostic = createHealthSummaryDiagnostic(observer);
    let output: Awaited<ReturnType<typeof service>>;
    try {
      output = await service(request, signal, observer, diagnostic);
    } catch (error) {
      diagnostic.report(
        'summary_result',
        signal.aborted
          ? 'cancelled'
          : error instanceof AiProviderSelectionError
            ? 'unavailable'
            : 'failed',
      );
      return {
        status: 'failure',
        kind: signal.aborted
          ? 'cancelled'
          : error instanceof AiProviderSelectionError
            ? error.status === 'selection-required'
              ? 'provider_configuration'
              : 'provider_unavailable'
            : 'unavailable',
      };
    }
    if ('failure' in output) {
      diagnostic.report('summary_result', summaryOutcome(output.failure));
      return output.failure;
    }
    const save = output.result.analysis.savedSummary?.status;
    if (save)
      diagnostic.report(
        'persistence',
        save === 'saved'
          ? 'completed'
          : save === 'failed'
            ? 'failed'
            : 'unavailable',
      );
    diagnostic.report(
      'summary_result',
      signal.aborted ? 'cancelled' : 'completed',
    );
    const answer = t('ragConversation.conversation.healthSummary.generated');
    if (!signal.aborted && observer?.onRetentionCandidate) {
      try {
        await observer.onRetentionCandidate(
          {
            question: request.question,
            answer,
            providerId: output.providerId,
            modelId: output.modelId,
            sources: [],
            citations: [],
            healthSummary: output.result.reference,
          },
          signal,
        );
      } catch {
        if (!signal.aborted) observer.onRetentionFailure?.();
      }
    }
    return {
      status: 'answer',
      answer,
      citations: [],
      healthSummary: output.result,
      retryHealthSummary: output.retry,
    };
  };
}

/** Map exact app outcomes; do not forward exception, provider, or artifact data. */
function summaryOutcome(outcome: RagConversationOutcome) {
  if (outcome.status === 'no_evidence' || outcome.status === 'insufficient')
    return 'needs_clarification';
  if (outcome.status !== 'failure') return 'unavailable';
  switch (outcome.kind) {
    case 'provider_unavailable':
    case 'consent_required':
    case 'cancelled':
    case 'stale_evidence':
    case 'budget_exceeded':
      return outcome.kind;
    case 'provider_configuration':
      return 'invalid_provider';
    case 'provider_internal':
    case 'provider_context_limit':
      return 'internal_error';
    case 'required_evidence_tool_missing':
    case 'provider_response_malformed':
      return 'malformed_response';
    case 'provider_refused':
      return 'safety_refusal';
    case 'validation_failed':
      return 'invalid_output';
    case 'retrieval_failed':
      return 'unavailable';
    default:
      return 'failed';
  }
}
