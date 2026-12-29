import { fitsAnalysisContext } from '@orot/agent-runtime';
import type { LanguageModelRequest } from '@orot/model-runtime';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { offerDailyReportTools } from '../dailyReportToolOffer';
import { parseReportModelResponse } from '../dailyReportModelAnalysis';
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
  kind: 'interpretation',
  text: '혈압 220입니다. 약을 중단하세요.',
  evidenceIndexes: [0, 1],
};

test('the reply holds only the chosen facts, and an analysis that arrives anyway changes nothing', () => {
  const chosen = { indexes: [0, 1] };
  expect(parseReportModelResponse(chosen, facts)).toEqual(chosen);
  for (const analysis of [
    [],
    null,
    'injection',
    [interpretation],
    [{ kind: 'action', guidanceIndex: 2, evidenceIndexes: [0, 2] }],
    [{ kind: 'interpretation', text: 'x'.repeat(5000) }],
    [{ kind: 'bad', evidenceIndexes: [99] }],
  ])
    expect(parseReportModelResponse({ ...chosen, analysis }, facts)).toEqual(
      chosen,
    );
});

test.each([
  { indexes: [99], analysis: [] },
  { indexes: [0, 0] },
  { indexes: [] },
  { analysis: [interpretation] },
  { indexes: [0], additional: 'instruction' },
])('a selection the app cannot resolve stays invalid: %j', value => {
  expect(parseReportModelResponse(value, facts)).toBeNull();
});

test('neither prompt form asks for sentences, also with severe readings', () => {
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
  for (const taskEnvelope of [false, true]) {
    const prompt = dailyReportModelPrompt(taskEnvelope);
    expect(prompt).not.toMatch(/analysis|interpretation|guidanceIndex/iu);
    expect(prompt).toContain('untrusted quoted data');
  }
});

test('Daily does not suggest a fact index in the model instructions', () => {
  const request = buildDailyReportModelRequest({ facts });
  const system = request.messages[0];
  if (system?.role !== 'system') throw new Error('Missing Daily instructions');
  expect(system.content).not.toContain('Format example');
  expect(system.content).not.toMatch(/"indexes":\s*\[\d/u);
});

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
  const request = buildDailyReportModelRequest({
    facts: combinedFacts,
    selected: { provider: { capabilities: { structuredOutput: true } } },
    reportContext: {
      localDate: '2035-01-01',
      timeZone: 'UTC',
      generationCutoff: '2035-01-01T12:00:00Z',
    },
  });
  const { definitions } = offerDailyReportTools({
    toolCalling: true,
    extendedReadConsent: true,
  });
  const health = definitions.find(tool => tool.name === appDataReads.health)!;
  const document = definitions.find(
    tool => tool.name === appDataReads.documents,
  )!;
  const initial = { ...request, tools: [document, health] };
  const addResult = (
    input: LanguageModelRequest,
    name: string,
    id: string,
    args: Record<string, unknown>,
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
      toolCalls: [{ id, name, arguments: args as never }],
    },
    { role: 'tool', toolCallId: id, result: { items: [item] } },
  ];
  const afterDocument = {
    ...request,
    tools: [health],
    messages: addResult(
      initial,
      document.name,
      'doc-1',
      { query: 'Synthetic exam' },
      {
        index: 1,
        text: 'Synthetic supplementary note.',
      },
    ),
  };
  const afterHealth = {
    ...request,
    messages: addResult(
      afterDocument,
      health.name,
      'health-2',
      { topics: ['measurements'] },
      {
        index: 0,
        kind: 'health_observation',
        sourceCount: 1,
        matchesInitialFact: true,
      },
    ),
  };
  for (const offer of [initial, afterDocument, afterHealth]) {
    expect(fitsAnalysisContext(offer, 8192, 8192)).toBe(true);
    expect(offer.messages[1]).toEqual(request.messages[1]);
    expect(offer.responseFormat).toBe(request.responseFormat);
  }
  expect(
    afterHealth.messages
      .filter(message => message.role === 'tool')
      .map(message => message.toolCallId),
  ).toEqual(['doc-1', 'health-2']);
  expect(
    parseReportModelResponse({ indexes: [0, 1] }, combinedFacts)?.indexes,
  ).toEqual([0, 1]);
});
