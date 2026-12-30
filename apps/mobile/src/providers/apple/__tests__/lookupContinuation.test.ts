import {
  createEuropePmcEvidenceSearchTool,
  runMultiAgentWorkflow,
} from '@orot/agent-runtime';
import type { LanguageModelResponse } from '@orot/model-runtime';
import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import {
  publication,
  reference,
  workflowOptions,
} from '../../../../../../packages/agent-runtime/__tests__/multiAgent-external-evidence-fixtures';
import { FakeNativeBridge } from '../../../../../../packages/provider-apple/__tests__/providerTestSupport';
import { serializeAppleRequest } from '../serializeRequest';

test.each([
  [reference.evidenceId, 'result'],
  ['MED:54321', 'invalid_output'],
] as const)(
  'binds a new lookup ID only to received evidence (citation %s)',
  async (citation, expected) => {
    const search = jest.fn(async () => ({
      status: 'available' as const,
      publications: [publication],
    }));
    const tool = createEuropePmcEvidenceSearchTool({
      service: { search },
      consent: { authorize: async () => 'authorized' },
    });
    const native = new FakeNativeBridge();
    const requests: ReturnType<typeof serializeAppleRequest>[] = [];
    const call = {
      id: 'held-lookup',
      name: tool.id,
      arguments: { query: 'synthetic concepts' },
    };
    native.generate = async (request): Promise<LanguageModelResponse> => {
      requests.push(serializeAppleRequest(request));
      if (requests.length === 1)
        return { text: '', toolCalls: [call], finishReason: 'tool_calls' };
      const output = {
        type: 'result',
        value: { summary: 'Synthetic citation.' },
        citations: [citation],
      };
      return {
        text: JSON.stringify(output),
        structuredOutput: output,
        toolCalls: [],
        finishReason: 'complete',
      };
    };
    const provider = new AppleFoundationModelsProvider(native);
    const options = workflowOptions(provider, tool);
    const result = await runMultiAgentWorkflow({
      ...options,
      execution: {
        ...options.execution,
        modelId: 'system-default',
        recipient: 'device',
        remoteProcessing: false,
        // Ordinary interactive turns keep the offered tools and policy stable.
        budget: { ...options.execution.budget, executionLimits: 'unbounded' },
      },
      task: {
        ...options.task,
        isEvidenceIndependentResult: () => false,
        constrainCitationIds: true,
        nativeToolResultMode: 'evidence_references',
      },
    });
    expect(result.status).toBe(expected);
    expect(search).toHaveBeenCalledTimes(1);
    expect(result.checkpoint).toMatchObject({ modelCalls: 2, toolCalls: 1 });
    expect(requests).toHaveLength(2);
    const [lookup, answer] = requests;
    expect(lookup?.nativeToolChoice).toBe('auto');
    expect(answer?.nativeToolChoice).toBe('auto');
    expect(answer?.nativeTools).toEqual(lookup?.nativeTools);
    expect(answer?.nativeToolInstructions).toBe(lookup?.nativeToolInstructions);
    expect(answer?.nativeToolCalls).toEqual([call]);
    expect(answer?.nativeToolResults).toEqual([
      {
        toolCallId: call.id,
        result: expect.objectContaining({
          evidenceIds: [reference.evidenceId],
        }),
      },
    ]);
    expect(JSON.stringify(lookup?.nativeResponseSchema)).not.toContain(
      reference.evidenceId,
    );
    expect(JSON.stringify(answer?.nativeResponseSchema)).toContain(
      reference.evidenceId,
    );
    if (result.status === 'result')
      expect(result.citations).toEqual([reference]);
  },
);
