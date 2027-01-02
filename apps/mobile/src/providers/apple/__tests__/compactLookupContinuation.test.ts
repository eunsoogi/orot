import {
  DEFAULT_MULTI_AGENT_BUDGET,
  runMultiAgentWorkflow,
} from '@orot/agent-runtime';
import {
  providerSuccess,
  type LanguageModelProvider,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { createHealthContextTool } from '../../../conversationTools/healthContextTool';
import {
  healthContextFixture,
  window,
} from '../../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { ownsCanonicalHealthPromptEvidence } from '../../../aiFeatures/integration/healthContextEvidence';
import { restoreScopedConversationTask } from '../../../ragConversation/scopedConversationTask';
import { withCanonicalHealthPromptWitness } from '../../canonicalHealthPromptWitness';
import { serializeAppleRequest } from '../serializeRequest';

test('scoped lookup continuation sends the current aggregate compacted once and keeps its exact tool receipt', async () => {
  const fixture = await healthContextFixture();
  try {
    const tool = createHealthContextTool(fixture.read, fixture.registry, 'rag');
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
        if (requests.length === 1)
          return providerSuccess({
            text: '',
            toolCalls: [
              {
                id: 'record-read',
                name: tool.id,
                arguments: { window, topics: ['measurements'] },
              },
            ],
            finishReason: 'tool_calls' as const,
          });
        const receipt = request.messages.find(
          message => message.role === 'tool',
        );
        if (receipt?.role !== 'tool')
          throw Error('Missing actual lookup receipt');
        return providerSuccess({
          text: JSON.stringify({
            type: 'result',
            value: {
              answerKind: 'grounded',
              answer: '저장된 기록을 확인했어요.',
            },
            citations: (receipt.result as { evidenceIds: string[] })
              .evidenceIds,
          }),
          toolCalls: [],
          finishReason: 'complete' as const,
        });
      }),
    };
    const result = await runMultiAgentWorkflow({
      execution: {
        operationRunId: 'synthetic',
        providerId: provider.id,
        modelId: 'synthetic',
        recipient: 'device',
        remoteProcessing: false,
        allowedScope: { sourceKinds: ['personal_record'] },
        budget: { ...DEFAULT_MULTI_AGENT_BUDGET, timeoutMs: null },
      },
      provider,
      task: withCanonicalHealthPromptWitness(
        restoreScopedConversationTask('79:75:100000')!,
        item => ownsCanonicalHealthPromptEvidence(fixture.registry, item),
      ),
      request: '저장된 기록을 알려 주세요.',
      initialEvidence: { items: [], coverage: [], conflicts: [] },
      tools: [tool],
      consent: { authorize: async () => 'authorized' },
      revalidateEvidence: (references, signal) =>
        fixture.registry.revalidateEvidence(references, signal),
    });
    expect(result.status).toBe('result');
    expect(requests).toHaveLength(2);
    const continuation = requests[1]!;
    const original = continuation.messages.find(
      message => message.role === 'user',
    );
    if (original?.role !== 'user' || typeof original.content !== 'string')
      throw Error('Missing task evidence');
    const originalBody = JSON.parse(original.content);
    const serialized = serializeAppleRequest(continuation);
    const compact = JSON.parse(
      serialized.prompt.split('\n')[0]!.slice('user: '.length),
    );
    const source = originalBody.evidence[0];
    expect(compact.evidence).toHaveLength(1);
    expect(compact.evidence[0]).toMatchObject({
      evidenceId: source.evidenceId,
      content: { kind: 'health_context', facts: { topic: 'measurements' } },
    });
    expect(compact.coverage).toEqual(originalBody.coverage);
    expect(compact.conflicts).toEqual(originalBody.conflicts);
    expect(compact).not.toHaveProperty('answerRequirements');
    expect(compact).not.toHaveProperty('temporalRequirements');
    expect(serialized.nativeToolResults).toEqual([
      {
        toolCallId: 'record-read',
        result: {
          contentLocation: 'current_task_messages',
          evidenceIds: [source.evidenceId],
          coverage: originalBody.coverage,
          conflicts: originalBody.conflicts,
        },
      },
    ]);
    expect(result).toMatchObject({
      citations: [expect.objectContaining({ evidenceId: source.evidenceId })],
    });
  } finally {
    fixture.close();
  }
});
