// Synthetic scripted provider only: the non-blocking unreadable-source rule
// applies to local read-only searches, never to external research.
import { providerSuccess, type LanguageModelProvider } from '@orot/model-runtime';
import { runMultiAgentWorkflow, type EvidenceSearchTool } from '../src';

function run(tool: EvidenceSearchTool, generate: jest.Mock) {
  const provider: LanguageModelProvider = {
    kind: 'language-model',
    id: 'fixture',
    displayName: 'Fixture',
    capabilities: {
      inputTypes: ['text'],
      streaming: false,
      structuredOutput: false,
      toolCalling: true,
    },
    generate,
  };
  return runMultiAgentWorkflow({
    execution: {
      operationRunId: 'unavailable-read-boundary',
      providerId: provider.id,
      modelId: 'fixture',
      recipient: 'fixture',
      remoteProcessing: false,
      allowedScope: { sourceKinds: [tool.sourceKind] },
      budget: {
        maxModelCalls: 4,
        maxToolCalls: 1,
        maxResearchCycles: 1,
        maxPayloadBytes: 32000,
        maxOutputTokens: 512,
        timeoutMs: 60000,
        maxEvidenceItems: 5,
      },
    },
    provider,
    request: 'Summarize the treatment.',
    initialEvidence: { items: [], coverage: [], conflicts: [] },
    tools: [tool],
    consent: { authorize: async () => 'authorized' },
    revalidateEvidence: async () => true,
    task: {
      taskType: 'unavailable-read-boundary-fixture',
      taskVersion: '1',
      systemPrompt: 'Cite the evidence.',
      resultSchema: {
        type: 'object',
        properties: { summary: { type: 'string' } },
        required: ['summary'],
      },
      requiredToolEvidenceKinds: [tool.sourceKind],
      createMessages: () => [{ role: 'user', content: 'Summarize.' }],
      validateResult: (value) =>
        value && typeof value === 'object' && !Array.isArray(value)
          ? { status: 'valid', value }
          : { status: 'invalid', reason: 'Invalid summary' },
    },
  });
}

test('a failed external search still stops the turn as unavailable', async () => {
  const search = jest.fn(async () => {
    throw new Error('Synthetic external failure');
  });
  const generate = jest
    .fn()
    .mockResolvedValueOnce(
      providerSuccess({
        text: '',
        toolCalls: [{ id: 'call-1', name: 'external-literature', arguments: {} }],
        finishReason: 'tool_calls' as const,
      }),
    )
    .mockResolvedValue(
      providerSuccess({
        text: JSON.stringify({ type: 'result', value: { summary: 'x' }, citations: [] }),
        toolCalls: [],
        finishReason: 'complete' as const,
      }),
    );
  const result = await run(
    {
      id: 'external-literature',
      sourceKind: 'external_medical',
      execution: 'external_read_only',
      additionalModelCalls: 1,
      description: 'Search synthetic literature.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      parseInput: () => ({}),
      search,
    },
    generate,
  );
  expect(search).toHaveBeenCalledTimes(1);
  expect(result.status).toBe('unavailable');
  // No unreadable-source marker may be fabricated for an external tool.
  expect(JSON.stringify(result)).not.toContain('local_read_unavailable');
});
