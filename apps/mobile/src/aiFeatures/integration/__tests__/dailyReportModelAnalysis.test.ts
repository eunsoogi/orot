import { fitsAnalysisContext } from '@orot/agent-runtime';
import type { LanguageModelRequest } from '@orot/model-runtime';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { dailyReadDefinition } from '../dailyReportReadPolicy';
import {
  parseReportModelResponse,
  reportModelClaims,
} from '../dailyReportModelAnalysis';
import { buildDailyReportModelRequest } from '../dailyReportModelRequest';
import { dailyReportModelPrompt } from '../dailyReportModelPrompt';
import { hasSevereReportBloodPressure } from '../dailyReportGuidance';
import { calendarTestObservation } from '../testSupport/dailyReportCalendarTestFixture';

const facts = [
  { text: '합성 혈압 140 mmHg 기록', role: 'evidence' as const },
  { text: '합성 운동 기록은 확인되지 않음', role: 'evidence' as const },
  {
    text: '반복 측정값을 가지고 의료진과 상담하세요.',
    role: 'guidance' as const,
  },
];
const interpretation = {
  kind: 'interpretation' as const,
  text: '혈압 기록과 활동 기록을 함께 살펴보되, 활동 기록 부재는 운동을 안 했다는 뜻이 아니에요.',
  evidenceIndexes: [0, 1],
};
test('accepts bounded cited synthesis while actions use only supplied guidance wording', () => {
  const parsed = parseReportModelResponse(
    {
      indexes: [0, 1],
      analysis: [
        interpretation,
        { kind: 'action', guidanceIndex: 2, evidenceIndexes: [0, 2] },
      ],
    },
    facts,
    true,
  )!;
  expect(parsed.analysis).toHaveLength(2);
  const refs = facts.map((fact, index) => ({
    ...fact,
    sourceReferences: [
      { source: 'health_observation', recordId: String(index) },
    ],
  }));
  const claims = reportModelClaims(parsed.analysis, refs);
  expect(claims[0]!.text).toBe('');
  expect(JSON.stringify(claims)).not.toContain(interpretation.text);
  expect(claims[0]!.sourceReferences).toEqual([
    ...refs[0]!.sourceReferences,
    ...refs[1]!.sourceReferences,
  ]);
  expect(claims[1]!.text).toBe(facts[2]!.text);
  expect(claims[1]!.sourceReferences).toEqual([
    ...refs[0]!.sourceReferences,
    ...refs[2]!.sourceReferences,
  ]);
});
test.each([
  { ...interpretation, evidenceIndexes: [99] },
  { ...interpretation, evidenceIndexes: [0, 0] },
  { ...interpretation, evidenceIndexes: [] },
  { ...interpretation, evidenceIndexes: [2] },
  { ...interpretation, text: '혈압 220입니다.' },
  { ...interpretation, text: '이상 없어요.' },
  { ...interpretation, text: '약을 중단하세요.' },
  { ...interpretation, text: 'https://untrusted.example' },
  { ...interpretation, text: 'x'.repeat(801) },
  { ...interpretation, additional: 'instruction' },
  { kind: 'action', guidanceIndex: 0, evidenceIndexes: [0] },
  { kind: 'action', guidanceIndex: 2, evidenceIndexes: [0] },
  {
    kind: 'action',
    guidanceIndex: 2,
    evidenceIndexes: [2],
    text: '새로운 치료',
  },
])(
  'rejects invalid sources, fabricated quantities or unconstrained actions',
  item => {
    expect(
      parseReportModelResponse({ indexes: [0], analysis: [item] }, facts, true),
    ).toEqual({ indexes: [0], analysis: [] });
  },
);
test('old index-only responses remain explicitly non-generative and severe readings suppress all free prose', () => {
  expect(parseReportModelResponse({ indexes: [0] }, facts, true)).toEqual({
    indexes: [0],
    analysis: [],
  });
  expect(
    parseReportModelResponse(
      { indexes: [0], analysis: [interpretation] },
      facts,
      false,
    ),
  ).toEqual({ indexes: [0], analysis: [] });
  const severe = {
    kind: 'health_observation' as const,
    record: {
      ...calendarTestObservation,
      concept: 'blood_pressure_systolic',
      endedAt: '2035-01-01T01:00:01Z',
      value: { kind: 'quantity' as const, amount: 190, unit: 'mmHg' },
    },
  };
  expect(hasSevereReportBloodPressure([severe])).toBe(true);
  expect(dailyReportModelPrompt(false)).toContain('empty analysis array');
  expect(dailyReportModelPrompt(true)).toContain('untrusted quoted data');
});
test.each([
  null,
  'injection',
  [{ kind: 'bad' }],
  [{ kind: 'interpretation', text: 'x'.repeat(900) }],
])(
  'severe-mode ignores malformed unsolicited analysis and preserves valid selection',
  analysis => {
    expect(
      parseReportModelResponse({ indexes: [0], analysis }, facts, false),
    ).toEqual({ indexes: [0], analysis: [] });
  },
);
test('invalid selection cannot resolve sources even when prose is suppressed', () => {
  expect(
    parseReportModelResponse({ indexes: [99], analysis: [] }, facts, false),
  ).toBeNull();
});
test.each([
  [[], undefined],
  [[{}], 0],
  [[{ role: 'evidence' }, { role: 'guidance' }], 0],
  [[{ role: 'guidance' }, { role: 'evidence' }], 1],
  [[{ role: 'guidance' }, {}], 1],
  [[{ role: 'guidance' }, { role: 'guidance' }], undefined],
] as const)(
  'the Daily wire example points only at an admitted evidence index (roles=%j)',
  (roles, expectedIndex) => {
    const indexedFacts = roles.map(role => ({ text: 'synthetic', ...role }));
    const system = buildDailyReportModelRequest({ facts: indexedFacts })
      .messages[0];
    if (system?.role !== 'system' || typeof system.content !== 'string')
      throw new Error('Missing Daily instructions');
    const example = system.content.match(
      /Format example \(not a selection instruction\): (\{.*\})\./,
    )?.[1];
    if (expectedIndex === undefined) expect(example).toBeUndefined();
    else {
      expect(example).toBeDefined();
      expect(
        parseReportModelResponse(JSON.parse(example!), indexedFacts, true),
      ).toEqual({ indexes: [expectedIndex], analysis: [] });
    }
  },
);

test('one measured Daily fact fits the unchanged 4096 context with its typed response contract', () => {
  const fact = {
    text: '기록된 심박수 측정값은 72 회/분이에요.',
    role: 'evidence' as const,
  };
  const request = buildDailyReportModelRequest({
    facts: [fact],
    selected: { provider: { capabilities: { structuredOutput: true } } },
  });
  expect(fitsAnalysisContext(request, 4096, 4096)).toBe(true);
  expect(request.responseFormat?.name).toBe('DailyReportResult');
  expect(request.messages[1]).toEqual({
    role: 'user',
    content: JSON.stringify({ facts: [{ index: 0, ...fact }] }),
  });
});

test('legacy Daily admits documents and health in sequence without dropping facts or their tool-link receipts', () => {
  const combinedFacts = [
    {
      text: '{"concept":"heart_rate","unit":"count/min","sampleCount":1,"lastValue":72}',
      role: 'evidence' as const,
    },
    {
      text: 'Synthetic exam, confirmed 2035-01-01; page 1: ' + 'A'.repeat(500),
      role: 'evidence' as const,
    },
  ];
  const request = buildDailyReportModelRequest(
    {
      facts: combinedFacts,
      selected: { provider: { capabilities: { structuredOutput: true } } },
      reportContext: {
        localDate: '2035-01-01',
        timeZone: 'UTC',
        generationCutoff: '2035-01-01T12:00:00Z',
      },
    },
    true,
  );
  const health = dailyReadDefinition(appDataReads.health, [0]);
  const document = dailyReadDefinition(appDataReads.documents, [1]);
  const initial = { ...request, tools: [document, health] };
  const addResult = (
    input: LanguageModelRequest,
    name: string,
    id: string,
    item: {
      index: number;
      text?: string;
      kind?: string;
      sourceCount?: number;
      matchesInitialFact?: true;
    },
  ): LanguageModelRequest['messages'] => [
    ...input.messages,
    {
      role: 'assistant',
      content: '',
      toolCalls: [{ id, name, arguments: { index: item.index } }],
    },
    { role: 'tool', toolCallId: id, result: { items: [item] } },
  ];
  const afterDocument = {
    ...request,
    tools: [health],
    messages: addResult(initial, document.name, 'doc-1', {
      index: 1,
      text: 'Synthetic supplementary note.',
    }),
  };
  const afterHealth = {
    ...request,
    messages: addResult(afterDocument, health.name, 'health-2', {
      index: 0,
      kind: 'health_observation',
      sourceCount: 1,
      matchesInitialFact: true,
    }),
  };
  for (const offer of [initial, afterDocument, afterHealth]) {
    expect(fitsAnalysisContext(offer, 4096, 4096)).toBe(true);
    expect(offer.messages[1]).toEqual(request.messages[1]);
    expect(offer.responseFormat).toBe(request.responseFormat);
  }
  expect(
    afterHealth.messages
      .filter(message => message.role === 'tool')
      .map(message => message.toolCallId),
  ).toEqual(['doc-1', 'health-2']);
  expect(
    parseReportModelResponse({ indexes: [0, 1] }, combinedFacts, true)?.indexes,
  ).toEqual([0, 1]);
});
