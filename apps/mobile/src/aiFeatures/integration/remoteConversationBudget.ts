import {
  ANALYSIS_CONTEXT_TOKENS,
  estimatedMessagesTokens,
  type ConversationContextTurn,
  type ConversationPromptContext,
} from '@orot/agent-runtime';
import { declaredContextWindow } from '../../providers/selection/contextWindow';
import type { ProviderSelectionOption } from '../../providers/selection/types';

// Planning limits for history only. Neither value describes a vendor capacity,
// and the separate analysis window and output reserve do not apply.
const MAX_REMOTE_HISTORY_TOKENS = 100_000;
const DEFAULT_REMOTE_HISTORY_TOKENS = 50_000;

type BudgetOption = Pick<
  ProviderSelectionOption,
  | 'contextWindowTokens'
  | 'defaultConversationHistoryBudget'
  | 'nativeContextAdmission'
>;

/** The share of a request that earlier turns may use, for every model. */
export function remoteConversationHistoryBudget(option: BudgetOption) {
  const { contextWindowTokens } = declaredContextWindow(
    option.contextWindowTokens,
  );
  return !contextWindowTokens || option.defaultConversationHistoryBudget
    ? DEFAULT_REMOTE_HISTORY_TOKENS
    : Math.min(Math.floor(contextWindowTokens / 2), MAX_REMOTE_HISTORY_TOKENS);
}

/** The window that also bounds each summary request: one that is no larger than
 * the shared ceiling of a bounded request. Only the declared window decides,
 * never where the model runs. */
export function boundedSummaryWindow(option: BudgetOption) {
  const { contextWindowTokens } = declaredContextWindow(
    option.contextWindowTokens,
  );
  return contextWindowTokens && contextWindowTokens <= ANALYSIS_CONTEXT_TOKENS
    ? contextWindowTokens
    : undefined;
}

/** Earlier turns may use the history budget less `reserved`, the block that
 * carries earlier sessions. When a bounded model declares what one turn needs
 * beside history (`turnReserveTokens`), history gets at most the rest of the
 * window so it is summarized before a turn could overflow; a window smaller
 * than that reserve is not the one the declaration describes. `measured` is the
 * room that the exact request left instead. In a small window a summary may use
 * half of the budget, so it can travel with a verbatim tail, and one summary
 * request stays within the window (`conversationSummaryFits`). */
export function conversationHistorySizes(
  option: BudgetOption,
  reserved = 0,
  turnReserveTokens = 0,
  measured?: {
    budget: number;
    window: number;
    summaryRoom: number;
    nativeCount: boolean;
  },
) {
  const window = measured?.window ?? boundedSummaryWindow(option);
  const rest =
    window !== undefined && turnReserveTokens > 0
      ? window - turnReserveTokens
      : 0;
  const half = remoteConversationHistoryBudget(option);
  const budget =
    measured?.budget ?? (rest > 0 ? Math.min(half, rest) : half) - reserved;
  return {
    budget,
    bounded:
      window === undefined
        ? undefined
        : boundedSummary(
            budget,
            window,
            measured?.nativeCount ?? option.nativeContextAdmission === true,
            measured?.summaryRoom,
          ),
  };
}
export type BoundedSummary = ReturnType<typeof boundedSummary>;

function boundedSummary(
  budget: number,
  contextWindowTokens: number,
  nativeContextAdmission: boolean,
  measuredSummaryRoom?: number,
) {
  const maxOutputTokens = Math.max(
    1,
    Math.floor(measuredSummaryRoom ?? budget / 2),
  );
  return {
    budget,
    maxSummaryTokens: maxOutputTokens,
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
        maxOutputTokens,
      );
      return { room, summaryTokens };
    },
  };
}

/** Charge each redacted piece of dialogue once as a message through the shared
 * estimator (text plus its per-message cost). Local identifiers, the new
 * request, instruction text, tools, evidence and JSON framing are not history. */
export function conversationHistoryTokens(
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
