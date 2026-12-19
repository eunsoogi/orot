import { selectedDailyDocumentQuotes } from '../dailyReportDocumentQuoteStage';

const source = '🙂 Sodium 139 mmol/L at 06:00Z.';
const completed = (ranges: unknown) => ({
  text: JSON.stringify({ ranges }),
  finishReason: 'complete' as const,
  toolCalls: [],
});

test('slices exact approved characters rather than accepting model-written clinical prose', () => {
  expect(
    selectedDailyDocumentQuotes(
      completed([{ start: 3, end: source.length }]),
      source,
    ),
  ).toEqual(['Sodium 139 mmol/L at 06:00Z.']);
});

test.each(
  [
    [{ start: 1, end: 5 }], // half a surrogate
    [{ start: 0, end: 1 }], // half a surrogate
    [{ start: -1, end: 5 }],
    [{ start: 0, end: 999 }],
    [
      { start: 3, end: 8 },
      { start: 5, end: 9 },
    ],
    [{ start: 7, end: 7 }],
    [{ start: 2.5, end: 9 }],
    [{ start: 3, end: 9, prose: 'invented value' }],
  ].map(ranges => ({ ranges })),
)('rejects ambiguous or unsupported ranges: %j', ({ ranges }) => {
  expect(
    selectedDailyDocumentQuotes(completed(ranges), source),
  ).toBeUndefined();
});

test('only a completed, exact empty result means no relevant quote', () => {
  const empty = completed([]);
  expect(selectedDailyDocumentQuotes(empty, source)).toEqual([]);
  expect(
    selectedDailyDocumentQuotes(
      { ...empty, finishReason: 'content_filtered' },
      source,
    ),
  ).toBeUndefined();
  expect(
    selectedDailyDocumentQuotes(
      { ...empty, text: '{"ranges":[],"extra":true}' },
      source,
    ),
  ).toBeUndefined();
  expect(
    selectedDailyDocumentQuotes(
      {
        ...empty,
        structuredOutput: { ranges: [] },
        toolCalls: [{ id: 'unexpected', name: 'read', arguments: {} }],
      },
      source,
    ),
  ).toBeUndefined();
});

test('does not treat an overlong or unfinished selection as a quotation', () => {
  const text = 'A'.repeat(161);
  const response = completed([{ start: 0, end: 161 }]);
  expect(selectedDailyDocumentQuotes(response, text)).toBeUndefined();
  expect(
    selectedDailyDocumentQuotes(
      { ...response, finishReason: 'length_limit' },
      text,
    ),
  ).toBeUndefined();
});
