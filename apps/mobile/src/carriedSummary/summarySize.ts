import { estimatedTextTokens } from '@orot/agent-runtime';
import { remoteConversationHistoryBudget } from '../aiFeatures/integration/remoteConversationBudget';
import { declaredContextWindow } from '../providers/selection/contextWindow';
import type { ProviderSelectionOption } from '../providers/selection/types';
import { utf8Length } from '../storage/conversationPromptTurns';
import { CARRIED_SUMMARY_BODY_BYTES } from '../storage/carriedSummarySchema';

const MAX_SUMMARY_TOKENS = 3000;
const MAX_CONVERSATION_TOKENS = 32_000;
/** The block that carries the summary into a session may use a quarter of the
 * history budget, up to this limit. */
const MAX_BLOCK_TOKENS = 8000;
/** What that block needs besides the claims: the sentence at its top, its
 * message cost and the JSON framing. */
const BLOCK_FRAME_TOKENS = 112;
const RESPONSE_RESERVE = 1024;
const ENVELOPE_RESERVE = 256;
/** Room of the stored body for its token, times and escapes. */
const BODY_FRAME_BYTES = 1024;

/** The limit of the whole block as it is sent, from the declared window only. */
export const sessionBlockTokens = (
  option: Parameters<typeof remoteConversationHistoryBudget>[0],
) =>
  Math.min(
    MAX_BLOCK_TOKENS,
    Math.floor(remoteConversationHistoryBudget(option) / 4),
  );

/** All sizes follow the declared window only, never a model's name or place. */
export function carriedSummarySizes(
  option: Pick<
    ProviderSelectionOption,
    'contextWindowTokens' | 'defaultConversationHistoryBudget'
  >,
) {
  const budget = remoteConversationHistoryBudget(option);
  const { contextWindowTokens } = declaredContextWindow(
    option.contextWindowTokens,
  );
  const summaryTokens = Math.min(
    MAX_SUMMARY_TOKENS,
    sessionBlockTokens(option) - BLOCK_FRAME_TOKENS,
  );
  const outputTokens = Math.max(RESPONSE_RESERVE, summaryTokens);
  return {
    summaryTokens,
    conversationTokens: Math.min(MAX_CONVERSATION_TOKENS, budget),
    /** Everything the request may send. An undeclared window is taken as twice
     * the history budget, the same share that the budget has of a declared one. */
    inputTokens:
      (contextWindowTokens ?? budget * 2) - outputTokens - ENVELOPE_RESERVE,
    outputTokens,
    /** A small window is only admitted with an exact response limit. A large
     * one needs none, and a limit there would also cut a model's reasoning. */
    limitOutput: budget < MAX_CONVERSATION_TOKENS,
  };
}
export type CarriedSummarySizes = ReturnType<typeof carriedSummarySizes>;

/** The leading claims that fit. Claims are whole or left out, never cut. */
export function claimsWithinSummary(claims: readonly string[], tokens: number) {
  let kept = claims.length;
  while (kept > 0) {
    const json = JSON.stringify({ claims: claims.slice(0, kept) });
    if (
      estimatedTextTokens(json) <= tokens &&
      utf8Length(json) <= CARRIED_SUMMARY_BODY_BYTES - BODY_FRAME_BYTES
    )
      break;
    kept--;
  }
  return claims.slice(0, kept);
}
