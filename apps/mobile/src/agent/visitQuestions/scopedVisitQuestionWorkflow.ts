import { runVisitQuestionWorkflow } from './workflow';
import { retainScopedConversationRun } from '../../ragConversation/scopedConversationRetention';
/** Generation owns the live witness through the existing final task mapping.
 * Explicit reviewed save retains its separate historical provenance policy. */
export async function runScopedVisitQuestionWorkflow(
  input: Parameters<typeof runVisitQuestionWorkflow>[0],
) {
  let retained = false;
  try {
    const result = await runVisitQuestionWorkflow(input);
    if (result.status === 'ready')
      retained = retainScopedConversationRun(
        input.signal,
        input.prepared.scopedHealthRun,
        input.prepared.disposeHealthContextProof,
      );
    return result;
  } finally {
    if (!retained) {
      const cleanup = input.prepared.disposeHealthContextProof?.();
      if (!input.signal?.aborted) await cleanup;
    }
  }
}
