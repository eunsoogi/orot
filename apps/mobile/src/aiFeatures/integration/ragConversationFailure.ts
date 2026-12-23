import { reportConversationException } from '../../providers/conversationFailureDiagnostic';
import { reportConversationPreparationFailure } from './conversationHistoryFailure';
import type { RagConversationOutcome } from '../../ragConversation/service';
import { providerFailureKind } from '../../ragConversation/outcome';
import { ContinuationSourcesChangedError } from '../../storage/continuationSourcesChanged';
import { AiProviderSelectionError } from './provider';

/** Preserve the failed boundary without exposing provider error details. */
export function ragConversationFailure(
  error: unknown,
  signal: AbortSignal,
  stage: 'selection' | 'data' | 'workflow',
): RagConversationOutcome {
  if (stage === 'data') reportConversationPreparationFailure(error);
  // Data preparation already emits its more specific closed history category.
  else reportConversationException('conversation_dispatch', error);
  if (signal.aborted || (error instanceof Error && error.name === 'AbortError'))
    return { status: 'failure', kind: 'cancelled' };
  if (error instanceof ContinuationSourcesChangedError)
    return { status: 'failure', kind: 'stale_evidence' };
  if (error instanceof AiProviderSelectionError)
    return {
      status: 'failure',
      kind:
        error.status === 'selection-required'
          ? 'provider_configuration'
          : error.status === 'apple-model-not-ready'
            ? 'apple_model_not_ready'
            : (providerFailureKind(error.providerErrorCode) ??
              'provider_unavailable'),
    };
  return {
    status: 'failure',
    kind:
      stage === 'data'
        ? 'retrieval_failed'
        : stage === 'selection'
          ? 'provider_unavailable'
          : 'unavailable',
  };
}
