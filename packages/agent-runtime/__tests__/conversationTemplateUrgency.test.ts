import { providerFailure, providerSuccess, type LanguageModelRequest } from '@orot/model-runtime';
import { createEuropePmcEvidenceSearchTool, generateConversationTemplateProposal } from '../src';
import { makeProvider, workflowOptions } from './multiAgent-external-evidence-fixtures';

const tool = createEuropePmcEvidenceSearchTool({
  service: { search: async () => ({ status: 'available', publications: [] }) },
  consent: { authorize: async () => 'authorized' },
});

async function runRouter(request: string, args: Record<string, string>) {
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
    signal: new AbortController().signal,
  });
  return { intent, sent: seen[0] };
}

test('exposes urgency enum and context classification guidance on the shared router tool', async () => {
  const { intent, sent } = await runRouter('흉통이 뭐야? 진료 질문 만들어 줘', {
    intent: 'visit-questions',
    urgency: 'not-urgent',
  });
  const schema = sent?.tools?.[0]?.inputSchema as {
    required?: string[];
    properties: { urgency: { enum: string[] } };
  };
  expect(schema.required).toEqual(['intent', 'urgency']);
  expect(schema.properties.urgency.enum).toEqual(['urgent', 'not-urgent']);
  expect(String(sent?.messages[0]?.content)).toContain('Classify urgency as urgent');
  expect(String(sent?.messages[0]?.content)).toContain('Classify urgency as not-urgent');
  expect(intent).toBe('visit-questions');
});

test('Layer 2 is monotone add-only: urgency=urgent overrides any template intent to ordinary', async () => {
  const { intent } = await runRouter('흉통이 있는데 이게 뭐야? 진료 질문 만들어 줘', {
    intent: 'visit-questions',
    urgency: 'urgent',
  });
  expect(intent).toBe('ordinary');
});

test.each([
  '흉통이 뭐야? 진료 질문 만들어 줘',
  '지난달 흉통 기록 참고해서 건강 요약 다시 만들어 줘',
  '한숨도 못 잤어요. 일일 요약 만들어 줘',
  '심박수 119를 넘었어요. 일일 요약 다시 만들어 줘',
  '목에 담 걸렸어. 진료 질문 만들어 줘',
  'What is a heart attack? Make visit questions',
])('allows template when Layer 2 classifies deferred context as not-urgent: %s', async (req) => {
  const { intent } = await runRouter(req, {
    intent: 'visit-questions',
    urgency: 'not-urgent',
  });
  expect(intent).toBe('visit-questions');
});

test('fails closed on missing, non-string, or invalid urgency value, provider failure, or denied consent', async () => {
  const omitted = await runRouter('흉통이 뭐야? 진료 질문 만들어 줘', {
    intent: 'visit-questions',
  });
  expect(omitted.intent).toBeUndefined();

  for (const invalidUrgency of ['uncertain', 'maybe', 'not_urgent', 'low']) {
    const result = await runRouter('흉통이 뭐야?', {
      intent: 'visit-questions',
      urgency: invalidUrgency,
    });
    expect(result.intent).toBeUndefined();
  }

  const { provider: base, generate } = makeProvider([]);
  const provider = { ...base, capabilities: { ...base.capabilities, toolCalling: true } };
  generate.mockResolvedValueOnce(
    providerSuccess({
      text: '',
      finishReason: 'tool_calls',
      toolCalls: [
        {
          id: 'non-string-urgency',
          name: 'propose_conversation_template',
          arguments: { intent: 'visit-questions', urgency: false },
        },
      ],
    }),
  );
  const nonString = await generateConversationTemplateProposal({
    provider,
    execution: workflowOptions(provider, tool).execution,
    consent: { authorize: async () => 'authorized' },
    request: '흉통이 뭐야? 진료 질문 만들어 줘',
    signal: new AbortController().signal,
  });
  expect(nonString).toBeUndefined();

  generate.mockResolvedValueOnce(
    providerFailure({ kind: 'timeout', message: 'synthetic timeout', retryable: true }),
  );
  const failed = await generateConversationTemplateProposal({
    provider,
    execution: workflowOptions(provider, tool).execution,
    consent: { authorize: async () => 'authorized' },
    request: '흉통이 뭐야? 진료 질문 만들어 줘',
    signal: new AbortController().signal,
  });
  expect(failed).toBeUndefined();

  const denied = await generateConversationTemplateProposal({
    provider,
    execution: workflowOptions(provider, tool).execution,
    consent: { authorize: async () => 'denied' },
    request: '흉통이 뭐야? 진료 질문 만들어 줘',
    signal: new AbortController().signal,
  });
  expect(denied).toBeUndefined();
});
