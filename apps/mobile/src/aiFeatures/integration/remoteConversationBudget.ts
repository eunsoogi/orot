import {
  estimatedMessagesTokens,
  type ConversationContextTurn,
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

/** Response ceiling for one on-device summary. A quarter of a large window
 * would reach the whole 8,192 request ceiling of one summary request, so no
 * summary request could ever fit; this keeps room for the turns. */
const MAX_ON_DEVICE_SUMMARY_RESPONSE_TOKENS = 2048;

/** The on-device model's own window bounds history and every summary call.
 * History keeps the same share of the window as a remote route (half); the
 * vendor ceiling and remote default do not apply. A summary may use half of
 * the history budget, at most the response ceiling, so it can travel with a
 * verbatim tail. One summary request also stays within the smaller of the
 * window and the shared 8,192 analysis ceiling (`conversationSummaryFits`).
 * When the model declares what a turn needs beside history, history gets only
 * the rest of the window, so it is summarized before a turn could overflow.
 * A window smaller than that need is not the one the declaration describes. */
export function onDeviceConversationHistory(
  contextWindowTokens: number,
  nativeContextAdmission = false,
  turnReserveTokens = 0,
) {
  const half = Math.floor(contextWindowTokens / 2);
  const rest = contextWindowTokens - turnReserveTokens;
  const budget = rest > 0 ? Math.min(half, rest) : half;
  const maxOutputTokens = Math.max(
    1,
    Math.min(Math.floor(budget / 2), MAX_ON_DEVICE_SUMMARY_RESPONSE_TOKENS),
  );
  return {
    budget,
    bound: {
      contextWindowTokens,
      maxOutputTokens,
      // The model checks its window natively at send time (#3921).
      ...(nativeContextAdmission
        ? { nativeContextAdmission: true as const }
        : {}),
    },
    /** `room`: what these latest turns leave in the budget (compared with the
     * minimum before any summary call). `summaryTokens`: what the summary's
     * text may use, the room less the summary's own message cost, at most
     * half the budget and at most the response limit. The shared estimator
     * overcounts model tokens on purpose, so a summary inside this target
     * also stays inside its response limit. */
    summaryRoom(latest: readonly ConversationContextTurn[]) {
      const room = budget - conversationHistoryTokens({ turns: latest });
      const summaryTokens = Math.min(
        room - estimatedMessagesTokens([{ role: 'user', content: '' }]),
        Math.floor(budget / 2),
        maxOutputTokens,
      );
      return { room, summaryTokens };
    },
  };
}

/** Charge each redacted piece of dialogue once as a message through the shared
 * estimator (text plus its per-message cost). Local identifiers, the new
 * request, instruction text, tools, evidence and JSON framing are not history. */
function conversationHistoryTokens(
  { summary, turns }: ConversationPromptContext,
  limit = Infinity,
) {
  let tokens = summary
    ? estimatedMessagesTokens([{ role: 'user', content: summary }])
    : 0;
  for (const { question, answer } of turns) {
    tokens += estimatedMessagesTokens([
      { role: 'user', content: question },
      { role: 'assistant', content: answer },
    ]);
    // Stop early once over the limit; the caller only needs to know that.
    if (tokens > limit) return tokens;
  }
  return tokens;
}

export function fitsRemoteConversationHistory(
  context: ConversationPromptContext,
  limit: number,
) {
  return conversationHistoryTokens(context, limit) <= limit;
}
