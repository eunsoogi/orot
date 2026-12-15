import type {
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';

/** The read-once callback confines the full excerpt to quote selection. */
export function expectDailyQuoteExchange({
  requests,
  selectedIndex,
  preview,
  tail,
}: {
  requests: readonly LanguageModelRequest[];
  selectedIndex: number | undefined;
  preview: string;
  tail: string;
}) {
  expect(requests).toHaveLength(3);
  expect(JSON.stringify(requests[0])).not.toContain(preview);
  expect(JSON.stringify(requests[0])).not.toContain(tail);
  // The quote request closes over the authorized callback without offering a second read.
  expect(requests[1]?.tools).toBeUndefined();
  expect(requests[2]?.tools?.map(tool => tool.name)).toEqual([
    'local-health-context',
  ]);
  expect(requests[1]?.responseFormat?.name).toBe('DailyDocumentQuoteRanges');
  expect(requests[1]?.messages).toContainEqual({
    role: 'tool',
    toolCallId: 'synthetic-native-call',
    result: { index: selectedIndex, quoteSelectionPending: true },
  });
  expect(JSON.stringify(requests[1])).toContain(preview);
  expect(JSON.stringify(requests[1])).toContain(tail);
  expect(JSON.stringify(requests[2])).toContain('exactExcerptQuotes');
  expect(JSON.stringify(requests[2])).toContain(tail);
  expect(JSON.stringify(requests[2])).not.toContain(preview);
  expect(requests[2]?.messages.some(message => message.role === 'tool')).toBe(
    false,
  );
}

/** Select the exact synthetic quote from the authorized original, not metadata. */
export function dailyQuoteRangeReply(
  request: LanguageModelRequest,
  tail: string,
  final: LanguageModelResponse,
): LanguageModelResponse {
  const quote = request.messages.at(-1);
  if (quote?.role !== 'user' || typeof quote.content !== 'string')
    throw new Error('Missing authorized document quote offer.');
  const { text } = JSON.parse(quote.content) as { text: string };
  const start = text.lastIndexOf(tail);
  if (start < 0) throw new Error('Missing exact approved quote.');
  return {
    ...final,
    text: '',
    structuredOutput: { ranges: [{ start, end: start + tail.length }] },
  };
}
