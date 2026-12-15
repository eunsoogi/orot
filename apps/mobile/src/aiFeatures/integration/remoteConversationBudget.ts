import {
  estimatedMessagesTokens,
  type ConversationPromptContext,
} from '@orot/agent-runtime';
import { declaredContextWindow } from '../../providers/selection/contextWindow';
import type { ProviderSelectionOption } from '../../providers/selection/types';

// Planning limits for remote history only. Neither value describes a vendor
// capacity, and the separate analysis window and output reserve do not apply.
const MAX_REMOTE_HISTORY_TOKENS = 100_000;
const DEFAULT_REMOTE_HISTORY_TOKENS = 50_000;

export function remoteConversationHistoryBudget(
  option: Pick<
    ProviderSelectionOption,
    'contextWindowTokens' | 'defaultConversationHistoryBudget'
  >,
) {
  const { contextWindowTokens } = declaredContextWindow(
    option.contextWindowTokens,
  );
  return !contextWindowTokens || option.defaultConversationHistoryBudget
    ? DEFAULT_REMOTE_HISTORY_TOKENS
    : Math.min(Math.floor(contextWindowTokens / 2), MAX_REMOTE_HISTORY_TOKENS);
}

/** The on-device model's own window bounds history and every summary call.
 * History keeps the same share of the window as a remote route (half); the
 * vendor ceiling and remote default do not apply. A summary may use half of
 * the history budget, so it can travel with a verbatim tail. */
export function onDeviceConversationHistory(contextWindowTokens: number) {
  const budget = Math.floor(contextWindowTokens / 2);
  return {
    budget,
    bound: {
      contextWindowTokens,
      maxOutputTokens: Math.max(1, Math.floor(budget / 2)),
    },
  };
}

/** Charge each redacted piece of dialogue once as a message through the shared
 * estimator (text plus its per-message cost). Local identifiers, the new
 * request, instruction text, tools, evidence and JSON framing are not history. */
export function fitsRemoteConversationHistory(
  { summary, turns }: ConversationPromptContext,
  limit: number,
) {
  let tokens = summary
    ? estimatedMessagesTokens([{ role: 'user', content: summary }])
    : 0;
  for (const { question, answer } of turns) {
    tokens += estimatedMessagesTokens([
      { role: 'user', content: question },
      { role: 'assistant', content: answer },
    ]);
    if (tokens > limit) return false;
  }
  return tokens <= limit;
}
