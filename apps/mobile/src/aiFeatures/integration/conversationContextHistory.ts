import type { ConversationContextResult } from '@orot/agent-runtime';

/**
 * Maps the context workflow result to the prompt history the conversation
 * request already carries: ordered verbatim turns, their durable parents, an
 * optional app-owned summary, and the existing omission flag (#2765). The
 * omission notice is set only when older turns were actually left out.
 */
export function conversationContextHistory(result: ConversationContextResult) {
  if (result.status === 'unavailable') return null;
  const { turns, summary } = result.context;
  return {
    priorTurns: turns.map(({ question, answer }) => ({ question, answer })),
    historicalDialogueParents: turns.map(({ id, createdAt }) => ({
      id,
      createdAt,
    })),
    ...(summary ? { priorDialogueSummary: summary } : {}),
    omitted: result.status === 'fallback' && result.omittedOlderTurns,
    summaryRequests: result.summaryRequests,
  };
}
