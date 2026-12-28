import { reportConversationException } from '../providers/conversationFailureDiagnostic';
import { providerDiagnostic } from '../providers/diagnostics';
import { ContinuationSourcesChangedError } from '../storage/continuationSourcesChanged';
import type { RagConversationOutcome } from './outcome';

/** Only changed records get the text for changed records; other failures keep their own. */
export function conversationRunFailure(
  error: unknown,
  signal: AbortSignal | undefined,
  stage: 'data' | 'workflow',
): RagConversationOutcome {
  reportConversationException('conversation_run', error);
  if (
    signal?.aborted ||
    (error instanceof Error && error.name === 'AbortError')
  )
    return { status: 'failure', kind: 'cancelled' };
  if (error instanceof ContinuationSourcesChangedError)
    return { status: 'failure', kind: 'stale_evidence' };
  providerDiagnostic('rag', stage, 'failed');
  return {
    status: 'failure',
    kind: stage === 'data' ? 'retrieval_failed' : 'unavailable',
  };
}
