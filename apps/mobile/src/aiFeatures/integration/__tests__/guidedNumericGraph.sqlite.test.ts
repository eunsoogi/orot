import {
  DEFAULT_MULTI_AGENT_BUDGET,
  runMultiAgentWorkflow,
} from '@orot/agent-runtime';
import {
  providerSuccess,
  type LanguageModelRequest,
  type LanguageModelProvider,
} from '@orot/model-runtime';
import { restoreScopedConversationTask } from '../../../ragConversation/scopedConversationTask';
import { createHealthContextTool } from '../../../conversationTools/healthContextTool';
import { guidedConversationPeriod } from '../../../conversationTools/guidedHealthPeriod';
import {
  healthContextFixture,
  window,
} from '../testSupport/healthContextPersistenceFixture';
import { wrapEvidenceSearch } from '../wrapEvidenceSearch';

test.each([
  'ordinary',
  'typed',
  'invalid numeric',
  'invalid period',
  'denied source',
  'foreign tool',
  'fresh dialogue',
  'fresh continued',
] as const)(
  'actual guided graph dispatch uses the parsed numeric scope: %s',
  async mode => {
    const f = await healthContextFixture();
    const dialogue = mode === 'fresh dialogue';
    const continued = mode === 'fresh continued';
    const fresh = dialogue || continued;
    const typed = mode !== 'ordinary' && !fresh;
    try {
      const stock = createHealthContextTool(f.read, f.registry, 'rag');
      const search = jest.fn(stock.search);
      const guided = guidedConversationPeriod(
        { ...stock, search },
        false,
        typed,
      );
      const tool = wrapEvidenceSearch(guided, (_, __, dispatch) => dispatch());
      const proposal = {
        period: {
          mode: 'dates',
          fixedDates:
            mode === 'invalid period'
              ? { ...window, fromInclusive: window.toExclusive }
              : window,
        },
        topics: ['measurements'],
        ...(typed
          ? {
              numeric: {
                operation: 'threshold',
                threshold: {
                  concept: 'heart_rate',
                  unit: 'count/min',
                  operator: 'gt',
                  value: mode === 'invalid numeric' ? '70' : 70,
                },
              },
            }
          : {}),
      };
      const invalid = mode === 'invalid numeric' || mode === 'invalid period';
      const allowed = mode === 'ordinary' || mode === 'typed' || fresh;
      const parsed = tool.parseInput(proposal);
      if (invalid) expect(parsed).toBeUndefined();
      else expect(parsed).toBeDefined();
      if (typed && !invalid)
        expect(parsed).toHaveProperty('numeric.threshold.value', 70);
      const requests: LanguageModelRequest[] = [];
      const provider: LanguageModelProvider = {
        kind: 'language-model',
        id: 'synthetic',
        displayName: 'Synthetic',
        capabilities: {
          inputTypes: ['text'],
          streaming: false,
          structuredOutput: true,
          toolCalling: true,
        },
        generate: jest.fn(async request => {
          requests.push(request);
          if (dialogue)
            return providerSuccess({
              text: JSON.stringify({
                type: 'result',
                value: { answerKind: 'conversation', answer: '알겠어요.' },
                citations: [],
              }),
              toolCalls: [],
              finishReason: 'complete' as const,
            });
          if (requests.length === 1 || (continued && requests.length === 2))
            return providerSuccess({
              text: '',
              toolCalls: [
                {
                  id: 'numeric-read-' + requests.length,
                  name: mode === 'foreign tool' ? 'foreign-reader' : tool.id,
                  arguments:
                    continued && requests.length === 2
                      ? {
                          ...proposal,
                          detail: 'daily',
                          period: {
                            mode: 'dates',
                            fixedDates: {
                              ...window,
                              toExclusive: '2026-10-02T00:00:00Z',
                            },
                          },
                        }
                      : proposal,
                },
              ],
              finishReason: 'tool_calls' as const,
            });
          const citations = request.messages.flatMap(message =>
            message.role === 'tool'
              ? (message.result as { evidenceIds: string[] }).evidenceIds
              : [],
          );
          if (!citations.length) throw Error('Missing lookup receipt');
          return providerSuccess({
            text: JSON.stringify({
              type: 'result',
              value: {
                answerKind: 'grounded',
                answer: '저장된 기록을 확인했어요.',
              },
              citations: [...new Set(citations)],
            }),
            toolCalls: [],
            finishReason: 'complete' as const,
          });
        }),
      };
      const outcome = await runMultiAgentWorkflow({
        execution: {
          operationRunId: 'synthetic',
          providerId: provider.id,
          modelId: 'synthetic',
          recipient: 'device',
          remoteProcessing: false,
          allowedScope: {
            sourceKinds: [
              mode === 'denied source' ? 'external_medical' : 'personal_record',
            ],
          },
          budget: { ...DEFAULT_MULTI_AGENT_BUDGET, timeoutMs: null },
        },
        provider,
        task: restoreScopedConversationTask(
          fresh
            ? '81:86p1:100000'
            : typed
              ? '79:86p1:100000:typed-operation'
              : '79:86p1:100000',
        )!,
        request: dialogue
          ? '기록을 읽지 말고 인사만 해주세요.'
          : continued
            ? '기간의 심박수 평균과 첫날의 세부 기록을 알려주세요.'
            : '저장된 심박수 기록을 확인해 주세요.',
        initialEvidence: { items: [], coverage: [], conflicts: [] },
        tools: [tool],
        consent: { authorize: async () => 'authorized' },
        revalidateEvidence: (references, currentSignal) =>
          f.registry.revalidateEvidence(references, currentSignal),
      });
      if (fresh)
        expect(JSON.stringify(requests[0]?.messages)).toContain(
          'when the evidence answers the question, stop searching',
        );
      if (dialogue) {
        expect(outcome).toMatchObject({
          status: 'result',
          value: { answerKind: 'conversation' },
          citations: [],
        });
        expect(search).not.toHaveBeenCalled();
        expect(requests).toHaveLength(1);
        return;
      }
      if (!allowed) {
        expect(outcome.status).toBe('invalid_output');
        expect(search).not.toHaveBeenCalled();
        expect(requests).toHaveLength(mode === 'denied source' ? 0 : 1);
        return;
      }
      expect({
        status: outcome.status,
        calls: search.mock.calls.length,
        providerCalls: requests.length,
        ...(outcome.status === 'unavailable' ? { reason: outcome.reason } : {}),
      }).toEqual({
        status: 'result',
        calls: continued ? 2 : 1,
        providerCalls: continued ? 3 : 2,
      });
      expect(requests[0]?.tools?.[0]?.inputSchema).toHaveProperty(
        'properties.numeric',
        (tool.nativeToolInputSchema!.properties as Record<string, unknown>)
          .numeric,
      );
      expect(search.mock.calls[0]?.[0].input).toEqual(
        tool.parseInput(proposal),
      );
      if (continued) {
        expect(search.mock.calls[1]?.[0].input).toHaveProperty(
          'detail',
          'daily',
        );
        expect(search.mock.calls[1]?.[0].input).not.toEqual(
          search.mock.calls[0]?.[0].input,
        );
      }
    } finally {
      f.close();
    }
  },
);
