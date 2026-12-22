import {
  conversationSummaryFits,
  nativeConversationSummaryFits,
  nativeTokenMeter,
  type ConversationContextPorts,
  type ConversationContextTurn,
  type ConversationPromptContext,
} from '@orot/agent-runtime';
import type {
  ContextTokenPiece,
  LanguageModelProvider,
} from '@orot/model-runtime';
import { utf8ByteLength } from './evidenceUtils';
import {
  fitsRemoteConversationHistory,
  type onDeviceConversationHistory,
} from './remoteConversationBudget';

type Local = ReturnType<typeof onDeviceConversationHistory>;

/** History travels in the task context as JSON: one `priorDialogue` entry per
 * turn and the summary string. Each is counted as the prompt text it becomes,
 * so Korean prose costs what the model's tokenizer charges, not the estimate. */
function historyPieces({
  summary,
  turns,
}: ConversationPromptContext): Extract<ContextTokenPiece, { text: string }>[] {
  return [
    ...(summary === undefined
      ? []
      : [{ kind: 'prompt' as const, text: JSON.stringify(summary) }]),
    ...turns.map(({ question, answer }) => ({
      kind: 'prompt' as const,
      text: JSON.stringify({ question, answer }),
    })),
  ];
}

/** Most tokens the on-device tokenizer uses for ordinary conversation text.
 * Measured on the host: one per digit, 0.6 per character of Korean prose, less
 * than one per other ASCII character. The shared estimate charges Hangul three.
 * Letters outside ASCII and Hangul syllables keep their UTF-8 byte cost. */
function proseTokenCeiling(text: string) {
  const other = text.replace(/[ -~가-힣]/g, '');
  return text.length - other.length + utf8ByteLength(other);
}

/**
 * On-device history and compaction decisions with the selected model's own
 * token count (#2627 step D ratios unchanged): history may use half of the
 * window and a summary half of that, at most the response ceiling. Only a
 * choice that declares native admission uses it; undefined elsewhere. A failed
 * count decides that one check with the shared estimate exactly as before.
 */
export function onDeviceNativeHistoryPorts(
  provider: LanguageModelProvider,
  local: Local,
):
  | Required<
      Pick<ConversationContextPorts, 'fits' | 'fitsSummary' | 'summaryRoom'>
    >
  | undefined {
  const meter = local.bound.nativeContextAdmission
    ? nativeTokenMeter(provider)
    : undefined;
  if (!meter) return undefined;
  const tokens = async (context: ConversationPromptContext) =>
    (await meter.count(historyPieces(context))).reduce((a, b) => a + b, 0);
  return {
    async fits(context) {
      // A model count takes the model away from the open conversation, whose
      // next answer then rereads everything. History that fits by known counts
      // plus a ceiling for the rest needs no new count.
      const pieces = historyPieces(context);
      const known = meter.known(pieces);
      const upper = pieces.reduce(
        (total, { text }, index) =>
          total + (known[index] ?? proseTokenCeiling(text)),
        0,
      );
      if (upper <= local.budget) return true;
      try {
        return (await tokens(context)) <= local.budget;
      } catch {
        return fitsRemoteConversationHistory(context, local.budget);
      }
    },
    async fitsSummary(input) {
      return (
        (await nativeConversationSummaryFits(provider, input, local.bound)) ??
        conversationSummaryFits(input, local.bound)
      );
    },
    async summaryRoom(latest: readonly ConversationContextTurn[]) {
      try {
        const room = local.budget - (await tokens({ turns: latest }));
        // The summary's own framing: an empty summary string as it is sent.
        const framing = await tokens({ summary: '', turns: [] });
        const summaryTokens = Math.min(
          room - framing,
          Math.floor(local.budget / 2),
          local.bound.maxOutputTokens,
        );
        return { room, summaryTokens };
      } catch {
        return local.summaryRoom(latest);
      }
    },
  };
}
