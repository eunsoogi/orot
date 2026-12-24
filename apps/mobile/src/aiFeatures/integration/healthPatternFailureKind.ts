import type { MultiAgentRunResult } from '@orot/agent-runtime';
import { invalidOutputDiagnostic } from '../../providers/invalidOutputDiagnostic';
import { workflowUnavailableDiagnostic } from '../../providers/workflowUnavailableDiagnostic';
import {
  providerFailureKind,
  type RagConversationFailureKind,
} from '../../ragConversation/outcome';

/** Name the cause the runtime reported. The text about stored records belongs
 * to a failed read alone; a cause nobody can tell is an unconfirmed answer. */
export function healthPatternFailureKind(
  response: Exclude<MultiAgentRunResult<unknown>, { status: 'result' }>,
): RagConversationFailureKind {
  const provider =
    'providerErrorCode' in response
      ? providerFailureKind(response.providerErrorCode)
      : undefined;
  if (provider) return provider;
  const reason = 'reason' in response ? response.reason : undefined;
  switch (response.status) {
    case 'stale_evidence':
    case 'budget_exceeded':
      return response.status;
    case 'unavailable':
      switch (workflowUnavailableDiagnostic(reason)) {
        case 'workflow_search_failed':
        case 'workflow_search_unavailable':
          return 'retrieval_failed';
        default:
          return 'validation_failed';
      }
    case 'invalid_output':
      switch (invalidOutputDiagnostic(reason)) {
        case 'task_read_rejected':
          return 'retrieval_failed';
        // The app attaches the citations of a readable choice, so a missing
        // list or an added field is a refused answer, not an unreadable one.
        case 'task_json':
        case 'task_envelope_json':
        case 'task_envelope_object':
        case 'task_envelope_type':
        case 'task_envelope_value':
        case 'task_envelope_need':
          return 'provider_response_malformed';
        default:
          return 'validation_failed';
      }
    default:
      return 'validation_failed';
  }
}
