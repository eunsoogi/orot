// Synthetic scripted provider only: the non-blocking unreadable-source rule
// applies to local read-only searches, never to external research.
import { providerSuccess, type LanguageModelProvider } from '@orot/model-runtime';
import { runMultiAgentWorkflow, type EvidenceBatch, type EvidenceSearchTool } from '../src';

const reference = {
  sourceKind: 'personal_record' as const,
  sourceId: 'r1',
  sourceRevision: '1',
  evidenceId: 'e1',
  evidenceRevision: '1',
  locator: { recordId: 'r1' },
  effectiveTime: null,
  reviewState: 'reviewed' as const,
};
const retained: EvidenceBatch = {
  items: [{ ...reference, content: 'Synthetic retained treatment record.' }],
  coverage: [
    {
      sourceKind: 'personal_record',
      searchedSourceIds: ['r1'],
      gaps: [],
      truncated: false,
      resultLimit: 1,
      returnedCount: 1,
    },
  ],
  conflicts: [],
};
const empty: EvidenceBatch = { items: [], coverage: [], conflicts: [] };
const reply = (value: unknown) =>
  providerSuccess({
    text: JSON.stringify(value),
    toolCalls: [],
    finishReason: 'complete' as const,
  });

function run(
  tool: EvidenceSearchTool,
  generate: jest.Mock,
  { native = true, initialEvidence = empty } = {},
) {
  const provider: LanguageModelProvider = {
    kind: 'language-model',
    id: 'fixture',
    displayName: 'Fixture',
    capabilities: {
      inputTypes: ['text'],
      streaming: false,
      structuredOutput: false,
      toolCalling: native,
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
    initialEvidence,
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

test.each([
  ['native tool call', true],
  ['text research handoff', false],
] as const)(
  'after an unreadable local source, the %s answers from retained evidence',
  async (_route, native) => {
    const search = jest.fn(async (): Promise<EvidenceBatch> => {
      throw new Error('Synthetic protected read failure');
    });
    const tool: EvidenceSearchTool = {
      id: 'visit-card',
      sourceKind: 'personal_record',
      execution: 'local_read_only',
      description: 'Read the synthetic visit card.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      parseInput: () => ({}),
      search,
    };
    const generate = jest.fn();
    if (native)
      generate.mockResolvedValueOnce(
        providerSuccess({
          text: '',
          toolCalls: [{ id: 'call-1', name: tool.id, arguments: {} }],
          finishReason: 'tool_calls' as const,
        }),
      );
    else
      generate
        .mockResolvedValueOnce(reply({ type: 'request_evidence', need: 'missing_coverage' }))
        .mockResolvedValueOnce(reply({ toolId: tool.id, sourceKind: tool.sourceKind, input: {} }));
    generate.mockResolvedValue(
      reply({ type: 'result', value: { summary: 'Treatment summary.' }, citations: ['e1'] }),
    );
    const result = await run(tool, generate, { native, initialEvidence: retained });
    expect(search).toHaveBeenCalledTimes(1);
    // Same mixed evidence, same outcome: an answer citing only what was read.
    expect(result).toMatchObject({ status: 'result', citations: [reference] });
    if (result.status !== 'result') return;
    expect(result.coverage).toEqual([
      ...retained.coverage,
      expect.objectContaining({ unavailable: true, gaps: ['local_read_unavailable'] }),
    ]);
  },
);
