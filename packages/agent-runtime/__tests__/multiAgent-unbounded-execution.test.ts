import { providerSuccess, type LanguageModelRequest } from '@orot/model-runtime';
import { createEuropePmcEvidenceSearchTool, runMultiAgentWorkflow } from '../src';
import {
  makeProvider,
  publication,
  scriptedOutputs,
  workflowOptions,
} from './multiAgent-external-evidence-fixtures';

/** Exercise the production graph rather than only the policy accessor: twelve searches exceed
 * the old tool/model quotas and LangGraph's default step count, while retaining consent. */
function fixture(cancelAfter?: number) {
  const controller = new AbortController();
  let searched = 0;
  const search = jest.fn(async () => ({
    status: 'available' as const,
    publications: ++searched === 12 ? [publication] : [],
  }));
  const tool = createEuropePmcEvidenceSearchTool({
    service: { search },
    consent: { authorize: async () => 'authorized' },
  });
  const base = makeProvider([]).provider;
  const requests: LanguageModelRequest[] = [];
  const provider = {
    ...base,
    capabilities: {
      ...base.capabilities,
      toolCalling: true,
      requestControls: ['maxOutputTokens'] as const,
    },
    generate: async (request: LanguageModelRequest) => {
      requests.push(request);
      if (requests.length === cancelAfter) controller.abort();
      return requests.length <= 12
        ? providerSuccess({
            text: '',
            toolCalls: [
              {
                id: `call-${requests.length}`,
                name: tool.id,
                arguments: { query: `query ${requests.length}` },
              },
            ],
            finishReason: 'tool_calls' as const,
          })
        : providerSuccess({
            text: JSON.stringify({
              ...JSON.parse(scriptedOutputs()[2]!),
              value: { summary: 'x'.repeat(70_000) },
            }),
            toolCalls: [],
            finishReason: 'complete' as const,
          });
    },
  };
  const original = workflowOptions(provider, tool);
  const options = {
    ...original,
    execution: {
      ...original.execution,
      budget: {
        ...original.execution.budget,
        executionLimits: 'unbounded' as const,
        timeoutMs: null,
      },
    },
  };
  return { controller, search, requests, options };
}

test('unbounded interactive execution keeps searching beyond old quotas and accepts a large final answer', async () => {
  const f = fixture();
  const result = await runMultiAgentWorkflow(f.options, { signal: f.controller.signal });
  expect(result.status).toBe('result');
  expect(f.search).toHaveBeenCalledTimes(12);
  expect(f.requests).toHaveLength(13);
  expect(f.requests.every((request) => request.maxOutputTokens === undefined)).toBe(true);
  expect(f.options.consent.authorize).toHaveBeenCalledTimes(13);
  expect(result.status === 'result' && result.value.summary).toHaveLength(70_000);
});

test('unbounded execution still stops immediately on explicit cancellation', async () => {
  const f = fixture(10);
  const result = await runMultiAgentWorkflow(f.options, { signal: f.controller.signal });
  expect(result.status).toBe('cancelled');
  expect(f.requests).toHaveLength(10);
  expect(f.search).toHaveBeenCalledTimes(9);
});

test('unbounded execution cannot bypass exact-request consent or source freshness', async () => {
  const denied = fixture();
  denied.options.consent.authorize = jest.fn(async () => 'denied');
  expect((await runMultiAgentWorkflow(denied.options)).status).toBe('consent_required');
  expect(denied.requests).toHaveLength(0);
  const stale = fixture();
  stale.options.revalidateEvidence = jest.fn(async () => false);
  expect((await runMultiAgentWorkflow(stale.options)).status).toBe('stale_evidence');
  expect(stale.requests).toHaveLength(12);
});

test.each(['advancing', 'unchanged', 'conflicting', 'late-call', 'alternating'] as const)(
  'native report continuation distinguishes overlapping evidence from %s scope progress',
  async (mode) => {
    const rounds = mode === 'advancing' ? 10 : mode === 'alternating' ? 3 : 2;
    let page = 0;
    const search = jest.fn(async () => {
      const recordId = String(20000 + ++page);
      return {
        status: 'available' as const,
        publications: [
          mode === 'conflicting' && page > 1
            ? { ...publication, abstract: 'Different content at the same source revision.' }
            : publication,
          ...(mode === 'advancing' && page > 1
            ? [
                {
                  ...publication,
                  recordId,
                  originalUrl: 'https://europepmc.org/article/MED/' + recordId,
                },
              ]
            : []),
        ],
      };
    });
    const tool = createEuropePmcEvidenceSearchTool({
      service: { search },
      consent: { authorize: async () => 'authorized' },
    });
    const other = { ...tool, id: 'other-synthetic-publication-search' };
    const f = makeProvider([]);
    const provider = {
      ...f.provider,
      capabilities: { ...f.provider.capabilities, toolCalling: true },
    };
    f.generate.mockImplementation(async (request) => {
      f.requests.push(request);
      if (f.requests.length <= rounds || mode === 'late-call') {
        return providerSuccess({
          text: '',
          toolCalls: [
            {
              id: 'new-call-' + f.requests.length,
              name: mode === 'alternating' && f.requests.length === 2 ? other.id : tool.id,
              arguments: {
                query:
                  mode === 'advancing' || mode === 'late-call'
                    ? 'same scope'
                    : 'page ' + f.requests.length,
              },
            },
          ],
          finishReason: 'tool_calls',
        });
      }
      if (f.requests.length > rounds + 1)
        throw new Error('An already completed report was dispatched again.');
      return providerSuccess({
        text: scriptedOutputs()[2]!,
        toolCalls: [],
        finishReason: 'complete',
      });
    });
    const original = workflowOptions(provider, tool);
    const result = await runMultiAgentWorkflow({
      ...original,
      ...(mode === 'alternating' ? { tools: [tool, other] } : {}),
      task: { ...original.task, nativeEvidenceProgress: 'until_unchanged' },
      execution: {
        ...original.execution,
        budget: {
          ...original.execution.budget,
          executionLimits: 'unbounded',
          timeoutMs: null,
        },
      },
    });
    if (mode === 'conflicting' || mode === 'late-call') {
      expect(result.status).toBe('invalid_output');
      expect(search).toHaveBeenCalledTimes(2);
      expect(f.requests).toHaveLength(mode === 'late-call' ? 4 : 2);
      if (mode === 'late-call') expect(f.requests.at(-1)?.tools ?? []).toEqual([]);
      return;
    }
    if (result.status !== 'result') {
      throw new Error(
        'Expected a completed report: ' +
          ('reason' in result ? result.reason : result.status) +
          '; searches=' +
          search.mock.calls.length +
          ', requests=' +
          f.requests.length,
      );
    }
    // The model can complete directly after a checked unchanged observation. A different query remains available.
    expect(search).toHaveBeenCalledTimes(rounds);
    expect(f.requests).toHaveLength(rounds + 1);
    expect(f.requests.at(-1)?.messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ role: 'tool', toolCallId: 'new-call-' + rounds }),
      ]),
    );
    if (mode === 'unchanged' || mode === 'alternating')
      expect(f.requests.at(-1)?.tools).toEqual(
        expect.arrayContaining([expect.objectContaining({ name: tool.id })]),
      );
  },
);
