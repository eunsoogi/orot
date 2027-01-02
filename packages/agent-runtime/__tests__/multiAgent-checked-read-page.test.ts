import { providerSuccess, type JsonObject } from '@orot/model-runtime';
import { runMultiAgentWorkflow, type EvidenceSearchTool } from '../src';
import { referencesFromBatch } from '../src/multiAgent/evidence';
import { fixture as localFixture } from './langchain-evidenceTool-fixtures';
import { makeProvider, workflowOptions } from './multiAgent-external-evidence-fixtures';
import { fixture, response } from './nativeReadCorrectionFixture';
import { toLangChainMessages } from '../src/langchain/messages';
import { canonicalJson } from '../src/multiAgent/protocol';
import { preparePrivateOperationContext } from '../src/multiAgent/workflowPrivateContext';
import { operationJournalFixture } from './workflow-operation-journal-fixture';
import { unchangedReadReceipt } from '../src/multiAgent/checkedNativeReadScope';

const pageCoverage = {
  sourceKind: 'generated_artifact' as const,
  selectionMethod: 'paged_retrieval' as const,
  searchedSourceIds: [],
  gaps: [],
  truncated: true,
  resultLimit: 1,
  returnedCount: 0,
  nextCursor: 'page-3',
};

test('an overlapping checked page exposes only its actual next cursor and allows that distinct page', async () => {
  const { domain, batch } = localFixture();
  const first = { ...batch.items[0]!, sourceKind: 'generated_artifact' as const };
  const last = {
    ...first,
    sourceId: 'other',
    evidenceId: 'other-evidence',
    locator: { row: 2 },
    content: 'Another checked artifact.',
  };
  const read = jest.fn(async (input: JsonObject) => {
    const cursor = input.cursor;
    const item = cursor === 'page-3' ? last : first;
    return {
      items: [item],
      conflicts: [],
      coverage: [
        {
          ...pageCoverage,
          searchedSourceIds: [item.sourceId],
          returnedCount: 1,
          ...(cursor === 'page-3'
            ? { truncated: false, nextCursor: undefined }
            : { nextCursor: cursor === 'page-2' ? 'page-3' : 'page-2' }),
        },
      ],
    };
  });
  const tool: EvidenceSearchTool = {
    ...domain,
    sourceKind: 'generated_artifact',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string' }, cursor: { type: 'string' } },
      required: ['query'],
      additionalProperties: false,
    },
    parseInput(value) {
      return value &&
        typeof value === 'object' &&
        'query' in value &&
        typeof value.query === 'string'
        ? {
            query: value.query,
            ...('cursor' in value && typeof value.cursor === 'string'
              ? { cursor: value.cursor }
              : {}),
          }
        : undefined;
    },
    search: (request) => read(request.input),
  };
  const f = makeProvider([]);
  const provider = {
    ...f.provider,
    capabilities: { ...f.provider.capabilities, toolCalling: true },
  };
  const base = workflowOptions(provider, tool);
  f.generate.mockImplementation(async (request) => {
    f.requests.push(request);
    if (f.requests.length === 3)
      expect(request.messages).toContainEqual({
        role: 'tool',
        toolCallId: 'page-2',
        result: unchangedReadReceipt([pageCoverage]),
      });
    if (f.requests.length <= 3)
      return providerSuccess({
        text: '',
        toolCalls: [
          {
            id: `page-${f.requests.length}`,
            name: tool.id,
            arguments: {
              query: 'records',
              ...(f.requests.length > 1 ? { cursor: `page-${f.requests.length}` } : {}),
            },
          },
        ],
        finishReason: 'tool_calls' as const,
      });
    return providerSuccess({
      text: JSON.stringify({
        type: 'result',
        value: { summary: 'Two checked results.' },
        citations: referencesFromBatch({ items: [first, last], coverage: [], conflicts: [] }),
      }),
      toolCalls: [],
      finishReason: 'complete' as const,
    });
  });
  const result = await runMultiAgentWorkflow({
    ...base,
    task: {
      ...base.task,
      nativeEvidenceProgress: 'until_unchanged',
      allowPagedGeneratedArtifacts: true,
    },
    tools: [tool],
    execution: {
      ...base.execution,
      allowedScope: { sourceKinds: ['generated_artifact'] },
      budget: { ...base.execution.budget, executionLimits: 'unbounded', timeoutMs: null },
    },
  });
  expect(read.mock.calls).toEqual([
    [{ query: 'records' }],
    [{ query: 'records', cursor: 'page-2' }],
    [{ query: 'records', cursor: 'page-3' }],
  ]);
  expect(result.status).toBe('result');
});

test.each([
  'exact',
  'changed-scope',
  'changed-cursor',
  'same-owner',
  'same-owner-changed-scope',
  'actual-last-cursor',
  'actual-earlier-cursor',
] as const)(
  'restored cached final keeps verified prior owner scope and cursor: %s',
  async (mode) => {
    const { journal } = operationJournalFixture();
    const { context, state } = fixture();
    const a = { ...context.options.tools[0]!, sourceKind: 'generated_artifact' as const };
    const b = { ...a, id: 'other-checked-reader' };
    const options = {
      ...context.options,
      task: { ...context.options.task, nativeEvidenceProgress: 'until_unchanged' as const },
      execution: {
        ...context.options.execution,
        allowedScope: { sourceKinds: ['generated_artifact'] as const },
      },
      tools: [a, b],
      operationJournal: journal,
    };
    const observedA = canonicalJson([a.id, [], [pageCoverage], []]);
    const actual = mode.startsWith('actual-');
    const lastPage = { ...pageCoverage, nextCursor: 'page-4' };
    const observedB = canonicalJson(
      actual
        ? [a.id, [], [lastPage], []]
        : [
            b.id,
            [],
            [
              {
                sourceKind: 'generated_artifact',
                searchedSourceIds: [],
                gaps: [],
                truncated: false,
                resultLimit: 1,
                returnedCount: 0,
              },
            ],
            [],
          ],
    );
    const receipt = unchangedReadReceipt([pageCoverage]);
    const paused = {
      ...context,
      options,
      finalizeAfterUnchangedRead: true as const,
      lastCheckedNativeObservation: mode.startsWith('same-owner') ? observedA : observedB,
      checkedNativeObservations: new Set([observedA, observedB]),
      nativeToolMessages: toLangChainMessages([
        {
          role: 'assistant',
          content: '',
          toolCalls: response('same', 'unchanged', a.id).toolCalls,
        },
        { role: 'tool', toolCallId: 'unchanged', result: receipt },
        {
          role: 'assistant',
          content: '',
          toolCalls: response('different', 'other', b.id).toolCalls,
        },
        { role: 'tool', toolCallId: 'other', result: { items: [] } },
        {
          role: 'assistant',
          content: '',
          toolCalls: response(mode.endsWith('changed-scope') ? 'changed' : 'same', 'cached', a.id)
            .toolCalls,
        },
        {
          role: 'tool',
          toolCallId: 'cached',
          result: {
            ...(mode === 'changed-cursor'
              ? unchangedReadReceipt([{ ...pageCoverage, nextCursor: 'not-checked' }])
              : mode === 'actual-last-cursor'
                ? unchangedReadReceipt([lastPage])
                : receipt),
            ...(!actual && { reused: true }),
          },
        },
      ]),
    };
    const boundary = { ...state, toolCalls: 3, phase: 'revised_response' as const };
    expect(await preparePrivateOperationContext(paused, boundary, 'final')).toBe(true);
    const resumed = Object.assign(fixture().context, { options });
    expect(
      await preparePrivateOperationContext(
        resumed,
        { ...boundary, awaitingAuthorization: 'final' },
        'final',
      ),
    ).toBe(mode === 'exact' || mode === 'same-owner' || mode === 'actual-last-cursor');
    if (mode === 'exact' || mode === 'same-owner' || mode === 'actual-last-cursor')
      expect(resumed.finalizeAfterUnchangedRead).toBe(true);
  },
);
