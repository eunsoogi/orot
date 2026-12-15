import {
  estimatedTextTokens,
  type ConversationPromptContext,
} from '@orot/agent-runtime';
import { declaredContextWindow } from '../../providers/selection/contextWindow';
import type { ProviderSelectionOption } from '../../providers/selection/types';

// Planning limits for remote history only. Neither value describes a vendor
// capacity, and the separate analysis window and output reserve do not apply.
const MAX_REMOTE_HISTORY_TOKENS = 100_000;
const DEFAULT_REMOTE_HISTORY_TOKENS = 50_000;

export function remoteConversationHistoryBudget(
  providerId: string,
  option: Pick<ProviderSelectionOption, 'contextWindowTokens'>,
) {
  const { contextWindowTokens } = declaredContextWindow(
    option.contextWindowTokens,
  );
  return !contextWindowTokens || providerId.startsWith('chatgpt-plan:')
    ? DEFAULT_REMOTE_HISTORY_TOKENS
    : Math.min(Math.floor(contextWindowTokens / 2), MAX_REMOTE_HISTORY_TOKENS);
}

/** Count each redacted piece of dialogue once. Local identifiers, the new
 * request, instruction text, tools, evidence and JSON framing are not history. */
export function fitsRemoteConversationHistory(
  { summary, turns }: ConversationPromptContext,
  limit: number,
) {
  let tokens = summary ? estimatedTextTokens(summary) : 0;
  for (const { question, answer } of turns) {
    tokens += estimatedTextTokens(question) + estimatedTextTokens(answer);
    if (tokens > limit) return false;
  }
  return tokens <= limit;
}
