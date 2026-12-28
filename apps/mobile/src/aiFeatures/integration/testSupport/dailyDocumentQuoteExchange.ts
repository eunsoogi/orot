import { dailyOfferedTools } from './dailyOfferedReads';
import { materialConceptWord } from '../materialWords';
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
  expect(requests[2]?.tools?.map(tool => tool.name)).toEqual(
    dailyOfferedTools.filter(name => name !== 'local-medical-documents'),
  );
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

/** Locate exact originally admitted observation and deferred document facts. */
export function openingDailyMixedIndexes(
  request: LanguageModelRequest,
  observationConcept: string,
) {
  const entry = request.messages.find(message => message.role === 'user');
  if (entry?.role !== 'user' || typeof entry.content !== 'string')
    throw new Error('Missing synthetic Daily inputs.');
  const { facts } = JSON.parse(entry.content) as {
    facts: { index: number; text: string }[];
  };
  const observationIndex =
    facts.find(fact =>
      fact.text.includes(materialConceptWord(observationConcept)),
    )?.index ?? -1;
  const documentIndex =
    facts.find(fact => fact.text.includes('"textRequiresRead":true'))?.index ??
    -1;
  expect(observationIndex).toBeGreaterThanOrEqual(0);
  expect(documentIndex).toBeGreaterThanOrEqual(0);
  expect(documentIndex).not.toBe(observationIndex);
  return { observationIndex, documentIndex };
}

/** Earlier authorized reads become inert facts, never replayable callbacks. */
export function expectDailyMixedInertReceipt(
  request: LanguageModelRequest,
  expected?: { name: string; index: number; result: unknown },
) {
  const carried = request.messages.at(-1);
  if (carried?.role !== 'user' || typeof carried.content !== 'string')
    throw new Error('Missing final Daily input.');
  expect(JSON.parse(carried.content).approvedEarlierReceipts).toEqual(
    expected ? [expected] : undefined,
  );
}
