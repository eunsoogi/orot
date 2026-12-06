// Synthetic records and a scripted provider only: a local read-only lookup
// fails while the responder can still answer from other current evidence.
import { providerSuccess, type LanguageModelProvider } from '@orot/model-runtime';
import {
  runMultiAgentWorkflow,
  validateEvidenceBatch,
  type EvidenceBatch,
  type EvidenceSearchTool,
  type MultiAgentWorkflowOptions,
} from '../src';
import { hasBlockingCoverage } from '../src/multiAgent/coveragePolicy';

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
const recordBatch: EvidenceBatch = {
  items: [{ ...reference, content: 'Synthetic dermatology treatment record' }],
  coverage: [
    {
      sourceKind: 'personal_record',
      searchedSourceIds: ['r1'],
      gaps: [],
      truncated: false,
      resultLimit: 5,
      returnedCount: 1,
    },
  ],
  conflicts: [],
};
const unavailableCoverage = {
  sourceKind: 'personal_record' as const,
  searchedSourceIds: [],
  gaps: ['local_read_unavailable'],
  truncated: false,
  resultLimit: 5,
  returnedCount: 0,
  unavailable: true as const,
};

function localTool(id: string, search: EvidenceSearchTool['search']): EvidenceSearchTool {
  return {
    id,
    sourceKind: 'personal_record',
    execution: 'local_read_only',
    description: 'Read synthetic records.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    parseInput: () => ({}),
    search,
  };
}

const toolCall = (name: string, id: string) =>
  providerSuccess({
    text: '',
    toolCalls: [{ id, name, arguments: {} }],
    finishReason: 'tool_calls' as const,
  });
const result = (citations: readonly string[]) =>
  providerSuccess({
    text: JSON.stringify({
      type: 'result',
      value: { summary: 'Treatment summary; the visit card could not be read.' },
      citations,
    }),
    toolCalls: [],
    finishReason: 'complete' as const,
  });

function options(
  generate: jest.Mock,
  tools: readonly EvidenceSearchTool[],
): MultiAgentWorkflowOptions<{ summary: string }> {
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
  return {
    execution: {
      operationRunId: 'unavailable-local-read',
      providerId: provider.id,
      modelId: 'fixture',
      recipient: 'fixture',
      remoteProcessing: false,
      allowedScope: { sourceKinds: ['personal_record'] },
      budget: {
        maxModelCalls: 4,
        maxToolCalls: 2,
        maxResearchCycles: 1,
        maxPayloadBytes: 32000,
        maxOutputTokens: 512,
        timeoutMs: 60000,
        maxEvidenceItems: 5,
      },
    },
    provider,
    request: 'Summarize my treatment and rewrite my visit questions.',
    initialEvidence: { items: [], coverage: [], conflicts: [] },
    tools,
    consent: { authorize: async () => 'authorized' },
    revalidateEvidence: async () => true,
    task: {
      taskType: 'unavailable-local-read-fixture',
      taskVersion: '1',
      systemPrompt: 'Cite the evidence.',
      resultSchema: {
        type: 'object',
        properties: { summary: { type: 'string' } },
        required: ['summary'],
      },
      requiredToolEvidenceKinds: ['personal_record'],
      createMessages: () => [{ role: 'user', content: 'Summarize.' }],
      validateResult(value) {
        return value &&
          !Array.isArray(value) &&
          typeof value === 'object' &&
          typeof value.summary === 'string'
          ? { status: 'valid', value: { summary: value.summary } }
          : { status: 'invalid', reason: 'Invalid summary' };
      },
    },
  };
}

test('a failed local read-only lookup is a reported, non-blocking gap', async () => {
  const failing = jest.fn(async () => {
    throw new Error('Synthetic protected read failure');
  });
  const records = jest.fn(async () => recordBatch);
  const generate = jest
    .fn()
    .mockResolvedValueOnce(toolCall('visit-card', 'call-1'))
    .mockResolvedValueOnce(toolCall('record-search', 'call-2'))
    .mockResolvedValueOnce(result(['e1']));
  const run = await runMultiAgentWorkflow(
    options(generate, [localTool('visit-card', failing), localTool('record-search', records)]),
  );
  expect(failing).toHaveBeenCalledTimes(1);
  expect(records).toHaveBeenCalledTimes(1);
  expect(run).toMatchObject({ status: 'result', citations: [reference] });
  if (run.status !== 'result') return;
  expect(run.coverage).toEqual([unavailableCoverage, ...recordBatch.coverage]);
  // The model saw the failure as a closed marker, never the adapter error text.
  const toolResults = JSON.stringify(generate.mock.calls[1]![0]);
  expect(toolResults).toContain('local_read_unavailable');
  expect(toolResults).toContain('"unavailable":true');
  expect(toolResults).not.toContain('Synthetic protected read failure');
});

test('a failed read with no other evidence still cannot ground an answer', async () => {
  const generate = jest
    .fn()
    .mockResolvedValueOnce(toolCall('visit-card', 'call-1'))
    .mockResolvedValue(result([]));
  const run = await runMultiAgentWorkflow(
    options(generate, [
      localTool('visit-card', async () => {
        throw new Error('Synthetic protected read failure');
      }),
    ]),
  );
  expect(run.status).toBe('needs_clarification');
});

test('a consent-bound local read keeps blocking the turn', async () => {
  const records = jest.fn(async () => recordBatch);
  const generate = jest
    .fn()
    .mockResolvedValueOnce(toolCall('visit-card', 'call-1'))
    .mockResolvedValue(result(['e1']));
  const run = await runMultiAgentWorkflow(
    options(generate, [
      localTool('visit-card', async () => ({ status: 'consent_required' as const })),
      localTool('record-search', records),
    ]),
  );
  expect(run.status).toBe('consent_required');
  expect(records).not.toHaveBeenCalled();
  expect(generate).toHaveBeenCalledTimes(1);
});

test('a read cancelled with the turn stays cancelled', async () => {
  const turn = new AbortController();
  const generate = jest
    .fn()
    .mockResolvedValueOnce(toolCall('visit-card', 'call-1'))
    .mockResolvedValue(result(['e1']));
  const run = await runMultiAgentWorkflow(
    options(generate, [
      localTool('visit-card', async () => {
        turn.abort();
        throw new Error('Synthetic cancelled read');
      }),
    ]),
    { signal: turn.signal },
  );
  expect(run.status).toBe('cancelled');
  expect(generate).toHaveBeenCalledTimes(1);
});

test('only an empty local gap may be marked unavailable', () => {
  const scope = { sourceKinds: ['personal_record' as const, 'external_medical' as const] };
  const budget = {
    maxModelCalls: 2,
    maxToolCalls: 1,
    maxResearchCycles: 1,
    maxPayloadBytes: 32000,
    maxOutputTokens: 512,
    timeoutMs: 60000,
    maxEvidenceItems: 5,
  };
  const empty = { items: [], conflicts: [] };
  expect(
    validateEvidenceBatch({ ...empty, coverage: [unavailableCoverage] }, scope, budget),
  ).toBeUndefined();
  for (const coverage of [
    { ...unavailableCoverage, sourceKind: 'external_medical' as const },
    { ...unavailableCoverage, gaps: [] },
    { ...unavailableCoverage, truncated: true },
    { ...unavailableCoverage, searchedSourceIds: ['r1'] },
    { ...unavailableCoverage, selectionMethod: 'ranked_retrieval' as const },
  ])
    expect(validateEvidenceBatch({ ...empty, coverage: [coverage] }, scope, budget)).toBeDefined();
  // An item cannot hide behind the marker: its count must match the batch.
  expect(
    validateEvidenceBatch(
      { ...recordBatch, coverage: [{ ...unavailableCoverage, returnedCount: 1 }] },
      scope,
      budget,
    ),
  ).toBeDefined();
  // Other gaps keep blocking exactly as before.
  expect(
    hasBlockingCoverage({
      ...recordBatch,
      coverage: [unavailableCoverage, ...recordBatch.coverage],
    }),
  ).toBe(false);
  expect(
    hasBlockingCoverage({
      ...recordBatch,
      coverage: [{ ...recordBatch.coverage[0]!, gaps: ['topic_result_limit_reached'] }],
    }),
  ).toBe(true);
  expect(hasBlockingCoverage({ ...empty, coverage: [unavailableCoverage] })).toBe(true);
});
