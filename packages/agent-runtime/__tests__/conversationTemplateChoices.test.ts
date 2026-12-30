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
