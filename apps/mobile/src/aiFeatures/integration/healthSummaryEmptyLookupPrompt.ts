import type { TaskResponderInput } from '@orot/agent-runtime';
import type { JsonObject, LanguageModelMessage } from '@orot/model-runtime';

/** An already-run empty native read is not proof of an empty database. Do
 * not alter tool offers or coverage checks; only shrink its next model turn. */
export function cleanEmptyPrivateSummaryRead({
  evidence,
}: TaskResponderInput): boolean {
  const [row] = evidence.coverage;
  return (
    !evidence.items.length &&
    !evidence.conflicts.length &&
    evidence.coverage.length === 1 &&
    row?.sourceKind === 'personal_record' &&
    row.returnedCount === 0 &&
    row.searchedSourceIds.length === 0 &&
    !row.truncated &&
    !row.unavailable &&
    !row.gaps.length
  );
}

export const emptyPrivateSummaryPrompt =
  'The completed read supplied no usable evidence for this answer. This does not establish that no records exist. If another offered in-scope local read can help, use it. Otherwise return a result with sections=[] and citations=[]; do not make factual claims.';

export const emptyPrivateSummaryContinuationPrompt =
  'This read returned no usable facts, not proof of no records. Use an offered in-scope tool only for a necessary fact and with its required consent. Uncertainty alone is not a reason to read. Otherwise return type=result with sections=[] and citations=[]; preserve uncertainty or clarification and invent nothing.';

export const emptyPrivateSummarySchema: JsonObject = {
  type: 'object',
  additionalProperties: false,
  required: ['sections'],
  properties: {
    sections: { type: 'array', maxItems: 0, items: { type: 'string' } },
  },
};

export function emptyPrivateSummaryMessages({
  request,
  evidence,
  context,
}: TaskResponderInput): readonly LanguageModelMessage[] {
  return [
    {
      role: 'user',
      content: JSON.stringify({
        request,
        ...(context === undefined ? {} : { context }),
        coverage: evidence.coverage,
      }),
    },
  ];
}
