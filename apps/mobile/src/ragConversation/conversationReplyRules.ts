import type { MultiAgentWorkflowOptions } from '@orot/agent-runtime';
import type { JsonValue } from '@orot/model-runtime';
import { requestsRoutedPossibilityReport } from './structuredPossibilityReport';

/** Ordinary answers and reports share provider terminals, with distinct presentation. */
export function conversationReplyRules(
  context: JsonValue | undefined,
): Pick<
  MultiAgentWorkflowOptions<unknown>,
  'conversationReply' | 'reportReply'
> {
  return requestsRoutedPossibilityReport({ context })
    ? { reportReply: true }
    : { conversationReply: true };
}
