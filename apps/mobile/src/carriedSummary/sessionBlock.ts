import {
  estimatedMessagesTokens,
  type MultiAgentExecutionIdentity,
} from '@orot/agent-runtime';
import type { createConversationArtifactStorage } from '../storage/conversationArtifactStorage';
import { sessionBlockTokens } from './summarySize';

type Execution = Pick<
  MultiAgentExecutionIdentity,
  'consentScope' | 'allowedScope'
>;

const notice =
  'An AI wrote this summary of earlier sessions. It is not a verified medical fact.';

export const sessionBlockCost = (text: string) =>
  estimatedMessagesTokens([{ role: 'user', content: text }]);

/** The block at the start of a session: one sentence and the carried summary.
 * Claims are left out whole, from the end. Undefined when none fits. */
export function sessionBlock(
  claims: readonly string[],
  option: Parameters<typeof sessionBlockTokens>[0],
) {
  const limit = sessionBlockTokens(option);
  for (let kept = claims.length; kept > 0; kept--) {
    const text = JSON.stringify({ notice, summary: claims.slice(0, kept) });
    if (sessionBlockCost(text) <= limit) return text;
  }
}

/** The summary may hold facts from records, memories, the conversation and
 * saved results. A request that may not name all of them goes without it, and
 * so does one that is limited to some sources or to a period. */
function mayCarry({ consentScope, allowedScope }: Execution) {
  return (
    [
      'health_records',
      'reviewed_memory',
      'conversation',
      'generated_artifacts',
    ].every(category => consentScope?.dataCategories.includes(category)) &&
    (
      ['personal_record', 'reviewed_memory', 'generated_artifact'] as const
    ).every(kind => allowedScope.sourceKinds.includes(kind)) &&
    !allowedScope.sourceIds &&
    !allowedScope.timeRange
  );
}

/** Reads the block for each request. The stored copy was made when the session
 * began, so it changes only when a source was deleted or closed: then it is
 * gone. A failed read also sends the request without it. */
export function sessionBlockReader(input: {
  readonly storage:
    | Partial<
        Pick<
          ReturnType<typeof createConversationArtifactStorage>,
          'readSessionSummary'
        >
      >
    | undefined;
  readonly session: Readonly<{ id: string; requestId?: string }> | undefined;
  readonly execution: Execution;
  readonly option: Parameters<typeof sessionBlockTokens>[0] | undefined;
}) {
  const { storage, session, execution } = input;
  const read = storage?.readSessionSummary;
  if (!read || !session || !mayCarry(execution)) return;
  return async () => {
    try {
      const claims = await read(session.id, session.requestId);
      return claims && sessionBlock(claims, input.option ?? {});
    } catch {
      return undefined;
    }
  };
}
