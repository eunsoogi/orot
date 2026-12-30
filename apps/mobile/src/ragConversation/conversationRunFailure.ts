import { reportConversationException } from '../providers/conversationFailureDiagnostic';
import { providerDiagnostic } from '../providers/diagnostics';
import { ReadRecordDeletedError } from '../storage/conversationWaitingReads';
import type { RagConversationOutcome } from './outcome';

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
  if (error instanceof ReadRecordDeletedError)
    return { status: 'failure', kind: 'read_record_deleted' };
  providerDiagnostic('rag', stage, 'failed');
  return {
    status: 'failure',
    kind: stage === 'data' ? 'retrieval_failed' : 'unavailable',
  };
}
