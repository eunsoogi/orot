import type { EvidenceBatch } from '@orot/agent-runtime';
import { utf8ByteLength } from '../../aiFeatures/integration/evidenceUtils';
import { healthContextSizeGaps } from '../../conversationTools/healthContextSizeGaps';
import { canonicalLiveHealthPayload } from '../canonicalLiveHealthPayload';
import { liveStockHealthCatalog } from '../liveStockHealthDescriptor';
import { liveResultLimit } from '../stockLiveToolCatalog';

const tool = 'local-health-context';
const batch = (
  contents: readonly string[],
  coverage: Partial<EvidenceBatch['coverage'][number]> = {},
): EvidenceBatch => ({
  items: contents.map((content, index) => ({
    sourceKind: 'personal_record',
    sourceId: `private-${index}`,
    sourceRevision: 'private',
    evidenceId: `e${index}`,
    evidenceRevision: 'r',
    content,
    locator: null,
    effectiveTime: null,
    reviewState: 'unreviewed',
  })),
  coverage: [
    {
      sourceKind: 'personal_record',
      searchedSourceIds: [],
      gaps: [],
      truncated: false,
      resultLimit: 5,
      returnedCount: contents.length,
      ...coverage,
    },
  ],
  conflicts: [],
});
const topic = (facts: object) => 'health_context: ' + JSON.stringify(facts);
function send(input: EvidenceBatch) {
  const { payload, serialized } = canonicalLiveHealthPayload(input)!;
  expect(liveStockHealthCatalog.acceptsResult(tool, serialized)).toBe(true);
  expect(serialized).not.toContain('private');
  return payload;
}
const sent = (input: EvidenceBatch) => {
  const { items, ...rest } = send(input);
  return {
    ...rest,
    topics: items.map(({ content }) =>
      JSON.parse(content.slice(content.indexOf('{'))),
    ),
  };
};
const big = 'x'.repeat(1000);
const { topics: topicsGap, withinTopic } = healthContextSizeGaps;

test('a cut read keeps its records and says what is missing', () => {
  const cut = { truncated: true, gaps: ['topic_result_limit_reached'] };
  expect(sent(batch([topic({ topic: 'sleep' })], cut))).toEqual({
    tool,
    topics: [{ topic: 'sleep' }],
    complete: false,
    gaps: ['topic_result_limit_reached'],
  });
});

test('words written for a person are never a gap, and the read stays partial', () => {
  expect(send(batch([], { gaps: ['Free text', '자유 글'] }))) //
    .toEqual({ tool, items: [], complete: false, gaps: [] });
});

test('a result of exactly the limit is whole, and one byte more is cut', () => {
  const empty = utf8ByteLength(
    canonicalLiveHealthPayload(batch(['a']))!.serialized,
  );
  const full = 'a'.repeat(liveResultLimit - empty + 1);
  expect(send(batch([full]))).toMatchObject({ complete: true, gaps: [] });
  expect(send(batch([full + 'a']))) //
    .toMatchObject({ items: [], complete: false, gaps: [topicsGap] });
});

test('one huge topic does not keep the smaller ones away', () => {
  const huge = topic({ topic: 'medications', text: big.repeat(33) });
  const small = topic({ topic: 'sleep' });
  expect(sent(batch([huge, small]))).toMatchObject({
    topics: [{ topic: 'sleep' }],
    complete: false,
    gaps: [topicsGap],
  });
});

test('a kind with several sources stays whole or is left out whole', () => {
  const quantities = Array.from({ length: 40 }, (_, index) => ({
    concept: `kind ${Math.floor(index / 2)}`,
    unit: 'kg',
    sensorSeries: index + 1,
    big,
  }));
  const { topics, gaps } = sent(batch([topic({ quantities })]));
  expect(gaps).toEqual([withinTopic]);
  const kept = topics[0].quantities.length;
  expect(kept % 2).toBe(0);
  expect(kept).toBeGreaterThan(28);
  expect(topics[0]).toEqual({
    quantities: quantities.slice(0, kept),
    leftOut: Array.from(
      { length: 20 - kept / 2 },
      (_, index) => `kind ${kept / 2 + index}`,
    ),
  });
});

test('one kind that is too large by itself is still named', () => {
  const quantities = [{ concept: '체중', big: big.repeat(40) }];
  expect(sent(batch([topic({ quantities })]))).toMatchObject({
    topics: [{ quantities: [], leftOut: ['체중'] }],
    gaps: [withinTopic],
  });
});

test.each([
  ['rows', undefined],
  ['a table', { shared: { source: 's' }, columns: ['name', 'text'] }],
])('medications in %s lose the last ones by name', (_name, table) => {
  const names = Array.from({ length: 40 }, (_, index) => `합성 약 ${index}`);
  const medications = table
    ? { ...table, rows: names.map(name => [name, big]) }
    : names.map(name => ({ name, text: big }));
  const [heard] = sent(batch([topic({ medications })])).topics;
  const rows = table ? heard.medications.rows : heard.medications;
  expect(rows.length).toBeGreaterThan(20);
  expect(heard.leftOut).toEqual(names.slice(rows.length));
  if (table) expect(heard.medications).toMatchObject(table);
});

test('symptoms keep the latest entries and count the older ones', () => {
  const latest = Array.from({ length: 40 }, (_, index) => ({ index, big }));
  const symptoms = { entryCount: 40, recordedDays: 40, latest };
  const [heard] = sent(batch([topic({ symptoms })])).topics;
  const kept = heard.symptoms.latest.length;
  expect(heard).toEqual({
    symptoms: { ...symptoms, latest: latest.slice(0, kept) },
    leftOut: { olderEntries: 40 - kept },
  });
  expect(kept).toBeGreaterThan(20);
});

test('a result of the wrong form is refused', () => {
  const item = { evidenceId: 'e', evidenceRevision: 'r', content: 'c' };
  const good = { tool, items: [item], complete: false, gaps: ['a_gap'] };
  const accepts = (value: object) =>
    liveStockHealthCatalog.acceptsResult(tool, JSON.stringify(value));
  expect(accepts(good)).toBe(true);
  for (const wrong of [
    { tool, items: [item] },
    { ...good, gaps: ['Free text'] },
    { ...good, gaps: ['diabetes'] },
    { ...good, complete: true },
    { ...good, unavailable: true },
    { ...good, private: 'x' },
    { tool, items: [], complete: true, gaps: [], unavailable: true },
  ])
    expect([wrong, accepts(wrong)]).toEqual([wrong, false]);
});
