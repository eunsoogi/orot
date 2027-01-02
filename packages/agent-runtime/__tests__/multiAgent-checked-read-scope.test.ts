import { providerSuccess } from '@orot/model-runtime';
import { createEuropePmcEvidenceSearchTool, runMultiAgentWorkflow } from '../src';
import {
  makeProvider,
  publication,
  reference,
  workflowOptions,
} from './multiAgent-external-evidence-fixtures';

type Turn =
  | 'distinct-reader'
  | 'distinct-query'
  | 'finalize-cached'
  | 'normalized-repeat'
  | 'closed-repeat'
  | 'denied';

test.each<Turn>([
  'distinct-reader',
  'distinct-query',
  'finalize-cached',
  'normalized-repeat',
  'closed-repeat',
  'denied',
])('shared report checked read scope: %s', async (mode) => {
  const nextPublication = {
    ...publication,
    recordId: '12346',
    originalUrl: 'https://europepmc.org/article/MED/12346',
  };
  const nextReference = {
    ...reference,
    evidenceId: 'MED:12346',
    locator: { ...reference.locator, recordId: '12346', originalUrl: nextPublication.originalUrl },
  };
  const searchA = jest.fn(async (query: string) => ({
    status: 'available' as const,
    publications: [query === 'second' ? nextPublication : publication],
  }));
  const searchB = jest.fn(async () => ({
    status: 'available' as const,
    publications: [nextPublication],
  }));
  const consent = { authorize: async () => 'authorized' as const };
  const a = createEuropePmcEvidenceSearchTool({
    service: { search: searchA },
    consent,
  });
  const b = {
    ...createEuropePmcEvidenceSearchTool({ service: { search: searchB }, consent }),
    id: 'other-synthetic-publication-search',
  };
  const f = makeProvider([]);
  const provider = {
    ...f.provider,
    capabilities: { ...f.provider.capabilities, toolCalling: true },
  };
  const wantsB = mode === 'distinct-reader' || mode === 'finalize-cached' || mode === 'denied';
  const wantsOtherQuery = mode === 'distinct-query';
  const finalCached =
    mode === 'finalize-cached' || mode === 'normalized-repeat' || mode === 'closed-repeat';
  const planned = [
    { name: a.id, query: 'first' },
    { name: a.id, query: 'first' },
    ...(wantsB
      ? [{ name: b.id, query: 'second' }]
      : wantsOtherQuery
        ? [{ name: a.id, query: 'second' }]
        : []),
    ...(finalCached ? [{ name: a.id, query: ' first ' }] : []),
    ...(mode === 'closed-repeat' ? [{ name: a.id, query: 'first' }] : []),
  ];
  f.generate.mockImplementation(async (request) => {
    f.requests.push(request);
    const next = planned[f.requests.length - 1];
    return next
      ? providerSuccess({
          text: '',
          toolCalls: [
            { id: `call-${f.requests.length}`, name: next.name, arguments: { query: next.query } },
          ],
          finishReason: 'tool_calls' as const,
        })
      : providerSuccess({
          text: JSON.stringify({
            type: 'result',
            value: { summary: 'Checked synthetic references.' },
            citations: wantsB || wantsOtherQuery ? [reference, nextReference] : [reference],
          }),
          toolCalls: [],
          finishReason: 'complete' as const,
        });
  });
  const original = workflowOptions(provider, a);
  if (mode === 'denied')
    (original.consent.authorize as jest.Mock)
      .mockResolvedValueOnce('authorized')
      .mockResolvedValueOnce('authorized')
      .mockResolvedValueOnce('denied');
  const result = await runMultiAgentWorkflow({
    ...original,
    tools: [a, b],
    task: { ...original.task, nativeEvidenceProgress: 'until_unchanged' },
    execution: {
      ...original.execution,
      budget: { ...original.execution.budget, executionLimits: 'unbounded', timeoutMs: null },
    },
  });
  expect(searchA).toHaveBeenCalledTimes(wantsOtherQuery ? 3 : 2);
  expect(searchB).toHaveBeenCalledTimes(wantsB && mode !== 'denied' ? 1 : 0);
  expect(result.status).toBe(
    mode === 'denied' ? 'consent_required' : mode === 'closed-repeat' ? 'invalid_output' : 'result',
  );
  if (finalCached) {
    expect(f.requests.at(-1)?.tools ?? []).toEqual([]);
    expect(f.requests.at(-1)?.messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: 'tool',
          toolCallId: `call-${planned.length - (mode === 'closed-repeat' ? 1 : 0)}`,
          result: {
            status: 'unchanged',
            reason: 'The checked evidence and coverage did not advance.',
            reused: true,
          },
        }),
      ]),
    );
  } else if (mode !== 'denied')
    expect(f.requests[2]?.tools).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: a.id }),
        expect.objectContaining({ name: b.id }),
      ]),
    );
});

test('an exactly exhausted empty read settles to a supported empty-result answer without another read', async () => {
  const search = jest.fn(async () => ({ status: 'available' as const, publications: [] }));
  const tool = createEuropePmcEvidenceSearchTool({
    service: { search },
    consent: { authorize: async () => 'authorized' },
  });
  const f = makeProvider([]);
  const provider = {
    ...f.provider,
    capabilities: { ...f.provider.capabilities, toolCalling: true },
  };
  const summary = 'The checked search found no matching record.';
  f.generate.mockImplementation(async (request) => {
    f.requests.push(request);
    return f.requests.length <= 3
      ? providerSuccess({
          text: '',
          toolCalls: [
            { id: `empty-${f.requests.length}`, name: tool.id, arguments: { query: 'empty' } },
          ],
          finishReason: 'tool_calls' as const,
        })
      : providerSuccess({
          text: JSON.stringify({ type: 'result', value: { summary }, citations: [] }),
          toolCalls: [],
          finishReason: 'complete' as const,
        });
  });
  const base = workflowOptions(provider, tool);
  const result = await runMultiAgentWorkflow({
    ...base,
    task: {
      ...base.task,
      nativeEvidenceProgress: 'until_unchanged',
      isEvidenceIndependentResult: (value) =>
        !!value && typeof value === 'object' && 'summary' in value && value.summary === summary,
    },
    execution: {
      ...base.execution,
      budget: { ...base.execution.budget, executionLimits: 'unbounded', timeoutMs: null },
    },
  });
  expect(search).toHaveBeenCalledTimes(2);
  expect(f.requests.at(-1)?.tools ?? []).toEqual([]);
  expect(result).toMatchObject({ status: 'result', value: { summary }, citations: [] });
});
