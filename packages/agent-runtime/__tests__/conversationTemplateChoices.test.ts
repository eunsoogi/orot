import { providerSuccess, type LanguageModelRequest } from '@orot/model-runtime';
import { createEuropePmcEvidenceSearchTool, generateConversationTemplateProposal } from '../src';
import { makeProvider, workflowOptions } from './multiAgent-external-evidence-fixtures';

const tool = createEuropePmcEvidenceSearchTool({
  service: { search: async () => ({ status: 'available', publications: [] }) },
  consent: { authorize: async () => 'authorized' },
});

/** Route one synthetic request with a fixed model choice and keep the sent request. */
async function route(choice: string, priorTemplate?: 'visit-questions') {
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
          id: 'synthetic-choice',
          name: 'propose_conversation_template',
          arguments: { intent: choice, urgency: 'not-urgent' },
        },
      ],
    });
  });
  const intent = await generateConversationTemplateProposal({
    provider,
    execution: workflowOptions(provider, tool).execution,
    consent: { authorize: async () => 'authorized' },
    request: '내 건강 기록 요약해 줘',
    ...(priorTemplate ? { priorTemplate } : {}),
    signal: new AbortController().signal,
  });
  return { intent, sent: seen[0] };
}

/** Health Record Summary was removed. Offering it again would let a typed or
 * voice request create a new saved summary. */
test.each([undefined, 'visit-questions' as const])(
  'never offers the removed Health Record Summary template (prior=%s)',
  async (prior) => {
    const { intent, sent } = await route('health-summary', prior);
    const schema = sent?.tools?.[0]?.inputSchema as {
      properties: { intent: { enum: string[] } };
    };
    expect(schema.properties.intent.enum).not.toContain('health-summary');
    expect(String(sent?.messages[0]?.content)).not.toContain('health-summary');
    expect(intent).toBeUndefined();
  },
);

test('keeps the remaining report templates', async () => {
  const { sent } = await route('ordinary');
  const schema = sent?.tools?.[0]?.inputSchema as {
    properties: { intent: { enum: string[] } };
  };
  expect(schema.properties.intent.enum).toEqual([
    'ordinary',
    'daily-report',
    'possibilities',
    'visit-questions',
  ]);
});
