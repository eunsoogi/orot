import type { MultiAgentWorkflowOptions } from '@orot/agent-runtime';
import { apiKeyProviderDescriptor } from '../providers/apiKey/apiKeyProviderRegistry';

/** Only the current text Conversation contract has content-free replay decisions.
 * Older task versions may still need their model-authored opening for review. */
export function journalVerifiedConversationDecisions(
  options: Pick<MultiAgentWorkflowOptions, 'execution' | 'photoInput'> & {
    readonly task: Pick<
      MultiAgentWorkflowOptions['task'],
      'taskType' | 'initialToolResponse'
    >;
  },
): boolean {
  return (
    options.task.taskType === 'grounded_rag_conversation' &&
    !options.task.initialToolResponse &&
    !options.photoInput &&
    apiKeyProviderDescriptor(options.execution.providerId) !== undefined
  );
}
