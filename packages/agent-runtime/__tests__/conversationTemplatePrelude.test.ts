import { providerSuccess, type LanguageModelRequest } from '@orot/model-runtime';
import { createEuropePmcEvidenceSearchTool, generateConversationTemplatePrelude } from '../src';
import { makeProvider, workflowOptions } from './multiAgent-external-evidence-fixtures';

const tool = createEuropePmcEvidenceSearchTool({
  service: { search: async () => ({ status: 'available', publications: [] }) },
  consent: { authorize: async () => 'authorized' },
});

async function prelude(args: Record<string, string | number>, classifyEvidenceIntent?: true) {
  const { provider: base, generate } = makeProvider([]);
  const provider = { ...base, capabilities: { ...base.capabilities, toolCalling: true } };
  const seen: LanguageModelRequest[] = [];
  generate.mockImplementation(async (sent: LanguageModelRequest) => {
    seen.push(sent);
    return providerSuccess({
      text: '',
      finishReason: 'tool_calls' as const,
      toolCalls: [{ id: 'synthetic', name: 'propose_conversation_template', arguments: args }],
    });
  });
  const result = await generateConversationTemplatePrelude({
    provider,
    execution: workflowOptions(provider, tool).execution,
    consent: { authorize: async () => 'authorized' },
    request: '요즘 자주 피곤해요.',
    classifyEvidenceIntent,
    signal: new AbortController().signal,
  });
  return { result, sent: seen[0]! };
}

const text = '피로 이야기를 함께 살펴볼게요.';
const ordinary = { intent: 'ordinary', urgency: 'not-urgent' };

test('always asks for an opening sentence, ahead of the choice', async () => {
  const { sent } = await prelude(ordinary);
  const schema = sent.tools![0]!.inputSchema as {
    properties: Record<string, unknown>;
    required: string[];
  };
  expect(Object.keys(schema.properties)).toEqual(['opening', 'openingLayout', 'intent', 'urgency']);
  // A small model leaves out a field that it may leave out.
  expect(schema.required).toEqual(['opening', 'openingLayout', 'intent', 'urgency']);
  expect(schema.properties.opening).toMatchObject({
    description: expect.stringContaining('only when the user asks for investigation'),
  });
  expect(schema.properties.opening).toMatchObject({
    description: expect.stringContaining('for thanks or greetings, reply naturally'),
  });
});

test.each([
  [{ openingLayout: 'card' }, 'card'],
  [{ openingLayout: 'plain' }, 'plain'],
  [{}, 'plain'],
  [{ openingLayout: 'banner' }, 'plain'],
] as const)('a layout hint never decides whether the opening exists: %j', async (hint, layout) => {
  const { result } = await prelude({ ...ordinary, opening: text, ...hint });
  expect(result).toEqual({ intent: 'ordinary', unreviewedOpening: { text, layout } });
});

test.each([
  [{ ...ordinary }, 'ordinary'],
  [{ ...ordinary, opening: '  ' }, 'ordinary'],
  [{ ...ordinary, opening: 7 }, 'ordinary'],
  [{ ...ordinary, opening: '가'.repeat(241) }, 'ordinary'],

  [{ intent: 'daily-report', urgency: 'not-urgent', opening: text }, 'daily-report'],
] as const)('keeps the choice and drops an unusable opening: %j', async (args, intent) => {
  const { result } = await prelude(args);
  expect(result).toEqual({ intent });
});

test.each([
  [text, text],
  [`피로는 흔한 문제입니다. ${text}`, text],
  [`피로하시군요!${text}`, text],
  // The reviewer then judges the sentence that would be shown.
  [`${text} 우선 푹 쉬세요.`, '우선 푹 쉬세요.'],
] as const)('hands on only the last sentence of an opening: %s', async (opening, last) => {
  const { result } = await prelude({ ...ordinary, opening });
  expect(result?.unreviewedOpening?.text).toBe(last);
});

test('says that the model called the turn urgent and hands on no opening', async () => {
  const { result } = await prelude({ intent: 'ordinary', urgency: 'urgent', opening: text });
  expect(result).toEqual({ intent: 'ordinary', urgent: true });
});

test.each(['record-aggregate', 'record-detail', 'general-knowledge', 'social'])(
  'same prelude returns only an ordinary evidence hint: %s',
  async (evidenceIntent) => {
    const { result, sent } = await prelude({ ...ordinary, evidenceIntent }, true);
    expect(result).toEqual({ intent: 'ordinary', evidenceIntent });
    expect(sent.tools).toHaveLength(1);
    expect(sent.toolChoice).toBe('required');
  },
);
test.each(['uncertain', 'unknown'])(
  'unusable evidence hint preserves ordinary route: %s',
  async (evidenceIntent) => {
    const { result } = await prelude({ ...ordinary, evidenceIntent }, true);
    expect(result).toEqual({ intent: 'ordinary' });
  },
);
test('urgent and explicit feature choices never carry ordinary evidence intent', async () => {
  expect(
    (await prelude({ ...ordinary, urgency: 'urgent', evidenceIntent: 'record-detail' }, true))
      .result,
  ).toEqual({ intent: 'ordinary', urgent: true });
  expect(
    (
      await prelude(
        { intent: 'daily-report', urgency: 'not-urgent', evidenceIntent: 'record-aggregate' },
        true,
      )
    ).result,
  ).toEqual({ intent: 'daily-report' });
});
