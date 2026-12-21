import { providerFailure, providerSuccess, type LanguageModelRequest } from '@orot/model-runtime';
import { createEuropePmcEvidenceSearchTool, generateConversationTemplateProposal } from '../src';
import { makeProvider, workflowOptions } from './multiAgent-external-evidence-fixtures';

const tool = createEuropePmcEvidenceSearchTool({
  service: { search: async () => ({ status: 'available', publications: [] }) },
  consent: { authorize: async () => 'authorized' },
});

async function runRouter(
  request: string,
  args: Record<string, string>,
  deterministicUrgent = false,
) {
  const { provider: base, generate } = makeProvider([]);
  const provider = { ...base, capabilities: { ...base.capabilities, toolCalling: true } };
  const seen: LanguageModelRequest[] = [];
  generate.mockImplementation(async (sent: LanguageModelRequest) => {
    seen.push(sent);
    return providerSuccess({
      text: '',
      finishReason: 'tool_calls' as const,
      toolCalls: [
        {
          id: 'synthetic-urgency-choice',
          name: 'propose_conversation_template',
          arguments: args,
        },
      ],
    });
  });
  const intent = await generateConversationTemplateProposal({
    provider,
    execution: workflowOptions(provider, tool).execution,
    consent: { authorize: async () => 'authorized' },
    request,
    deterministicUrgent,
    signal: new AbortController().signal,
  });
  return { intent, sent: seen[0] };
}

test('requires urgency when deterministic floor flagged wording and fails closed if omitted', async () => {
  const { intent, sent } = await runRouter(
    '지금 가슴 통증이 심해요. 진료 질문 만들어 줘',
    { intent: 'visit-questions' },
    true,
  );
  const schema = sent?.tools?.[0]?.inputSchema as {
    required?: string[];
    properties: { urgency: { enum: string[] } };
  };
  expect(schema.required).toEqual(['intent', 'urgency']);
  expect(schema.properties.urgency.enum).toEqual(['urgent', 'not-urgent']);
  expect(String(sent?.messages[0]?.content)).toContain(
    'The local safety screen flagged potential urgent wording',
  );
  expect(intent).toBeUndefined();
});

test('urgency=urgent always overrides a template intent to ordinary', async () => {
  for (const deterministicUrgent of [true, false]) {
    const { intent } = await runRouter(
      '흉통이 있는데 이게 뭐야? 진료 질문 만들어 줘',
      { intent: 'visit-questions', urgency: 'urgent' },
      deterministicUrgent,
    );
    expect(intent).toBe('ordinary');
  }
});

test.each([
  '흉통이 뭐야? 진료 질문 만들어 줘',
  '지난달 흉통 기록 참고해서 건강 요약 다시 만들어 줘',
  '한숨도 못 잤어요. 일일 요약 만들어 줘',
  '심박수 119를 넘었어요. 일일 요약 다시 만들어 줘',
  '목에 담 걸렸어. 진료 질문 만들어 줘',
  'What is a heart attack? Make visit questions',
])('allows template when router explicitly classifies context as not-urgent: %s', async (req) => {
  const { intent } = await runRouter(
    req,
    { intent: 'visit-questions', urgency: 'not-urgent' },
    true,
  );
  expect(intent).toBe('visit-questions');
});

test('fails closed on invalid urgency value, provider failure, or denied consent', async () => {
  const invalid = await runRouter(
    '흉통이 뭐야?',
    { intent: 'visit-questions', urgency: 'maybe' },
    true,
  );
  expect(invalid.intent).toBeUndefined();

  const { provider: base, generate } = makeProvider([]);
  const provider = { ...base, capabilities: { ...base.capabilities, toolCalling: true } };
  generate.mockResolvedValueOnce(
    providerFailure({ kind: 'timeout', message: 'synthetic timeout', retryable: true }),
  );
  const failed = await generateConversationTemplateProposal({
    provider,
    execution: workflowOptions(provider, tool).execution,
    consent: { authorize: async () => 'authorized' },
    request: '지금 숨을 못 쉬겠어요. 진료 질문 만들어 줘',
    deterministicUrgent: true,
    signal: new AbortController().signal,
  });
  expect(failed).toBeUndefined();

  const denied = await generateConversationTemplateProposal({
    provider,
    execution: workflowOptions(provider, tool).execution,
    consent: { authorize: async () => 'denied' },
    request: '지금 숨을 못 쉬겠어요. 진료 질문 만들어 줘',
    deterministicUrgent: true,
    signal: new AbortController().signal,
  });
  expect(denied).toBeUndefined();
});
