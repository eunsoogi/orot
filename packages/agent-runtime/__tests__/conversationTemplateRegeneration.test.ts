import { providerSuccess, type LanguageModelRequest } from '@orot/model-runtime';
import { createEuropePmcEvidenceSearchTool, generateConversationTemplateProposal } from '../src';
import { makeProvider, workflowOptions } from './multiAgent-external-evidence-fixtures';

const tool = createEuropePmcEvidenceSearchTool({
  service: { search: async () => ({ status: 'available', publications: [] }) },
  consent: { authorize: async () => 'authorized' },
});

async function route(request: string, priorTemplate?: 'visit-questions') {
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
          arguments: {
            intent: priorTemplate ? 'visit-questions-followup' : 'visit-questions',
            urgency: 'not-urgent',
          },
        },
      ],
    });
  });
  const intent = await generateConversationTemplateProposal({
    provider,
    execution: workflowOptions(provider, tool).execution,
    consent: { authorize: async () => 'authorized' },
    request,
    ...(priorTemplate ? { priorTemplate } : {}),
    signal: new AbortController().signal,
  });
  return { intent, system: String(seen[0]?.messages[0]?.content), user: seen[0]?.messages[1] };
}

/** A request to remake a widget result is a new deliverable for the model to
 * route like the widget button, not a "saved result" that stays ordinary. The
 * model still chooses; the app adds no phrase list. */
test.each([undefined, 'visit-questions' as const])(
  'tells the router that regenerating a deliverable creates a new one (prior=%s)',
  async (prior) => {
    const request = '진료 질문 다시 만들어 줘. 검사 전에 준비할 것도 넣어 줘';
    const result = await route(request, prior);
    expect(result.intent).toBe(prior ? 'visit-questions-followup' : 'visit-questions');
    expect(result.user).toEqual({ role: 'user', content: request });
    expect(result.system).toContain(
      'Asking to make one of these deliverables again, regenerate it, or write a new or rewritten version of it is a request to create that new deliverable',
    );
    expect(result.system).toContain('viewing or asking about a saved result');
    expect(result.system).not.toMatch(/histories, saved results,/);
    if (prior)
      expect(result.system).toContain(
        'Asking to regenerate or rewrite these visit questions is also a refinement of that template.',
      );
  },
);
