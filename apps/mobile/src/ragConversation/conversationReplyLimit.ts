import { replyOutputLimit } from '@orot/agent-runtime';
import type { JsonValue } from '@orot/model-runtime';
import { requestsRoutedPossibilityReport } from './structuredPossibilityReport';

/** How long one answer may be. A report has its own output rules. Every other
 * turn is one answer, also a question typed in a conversation about an analysis. */
export function conversationReplyLimit(
  context: JsonValue | undefined,
  contextWindowTokens: number | undefined,
) {
  return requestsRoutedPossibilityReport({ context })
    ? undefined
    : replyOutputLimit(contextWindowTokens);
}
