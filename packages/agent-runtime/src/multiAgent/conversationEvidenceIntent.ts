import type { LanguageModelResponse } from '@orot/model-runtime';

export const evidenceIntents = [
  'record-aggregate',
  'record-detail',
  'general-knowledge',
  'social',
  'uncertain',
] as const;
export type ConversationEvidenceIntent = (typeof evidenceIntents)[number];
export const evidenceIntentGuidance =
  ' For ordinary non-urgent turns, also classify the question: record-aggregate asks for a period summary, trend or comparison of personal measurements; record-detail asks for individual personal entries; general-knowledge asks for general information without personal records, including explicitly excluded records; social is a greeting, thanks or ordinary support. Choose uncertain for ambiguous/mixed requests, prior outputs or a request that needs clarification. This is advice about the question, not a tool choice or authorization.';

/** Strip only the opted-in semantic hint from the existing strict template parser.
 * An invalid hint cannot alter routing, and the original call shape stays checked. */
export function separateEvidenceIntent(reply: LanguageModelResponse, enabled?: true) {
  const [proposed] = reply.toolCalls;
  if (
    !enabled ||
    !proposed?.arguments ||
    typeof proposed.arguments !== 'object' ||
    Array.isArray(proposed.arguments)
  )
    return { parsed: reply, evidenceIntent: undefined };
  const { evidenceIntent: raw, ...args } = proposed.arguments;
  return {
    parsed: {
      ...reply,
      toolCalls: [{ ...proposed, arguments: args }, ...reply.toolCalls.slice(1)],
    },
    evidenceIntent: evidenceIntents.find((kind) => kind === raw),
  };
}
