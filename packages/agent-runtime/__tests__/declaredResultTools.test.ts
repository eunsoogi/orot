import {
  providerSuccess,
  type LanguageModelRequest,
  type LanguageModelResponse,
} from '@orot/model-runtime';
import {
  runMultiAgentWorkflow,
  type EvidenceSearchTool,
  type LocalActionTool,
  type MultiAgentWorkflowOptions,
} from '../src';
import { extractTranscriptRecap } from '../src/recap/extract';
import { readsLocallyAtMost } from '../src/multiAgent/declaredResultTools';
import { initialState, resumeState } from '../src/multiAgent/workflowSupport';
import { extractionFixture, foundOutput, recapInput } from './recap-fixtures';
import { makeProvider, workflowOptions } from './multiAgent-external-evidence-fixtures';

type Options = MultiAgentWorkflowOptions<{ summary: string }>;

const bookmark = {
  id: 'synthetic-bookmark',
  description: 'Bookmark the saved report on screen.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  result: { status: 'nothing_to_act_on', reason: 'no_saved_report' },
} as const;
const callFor = (name: string, id = 'call-1') =>
  providerSuccess<LanguageModelResponse>({
    text: '',
    toolCalls: [{ id, name, arguments: { target: 'synthetic' } }],
    finishReason: 'tool_calls' as const,
  });
const answer = providerSuccess<LanguageModelResponse>({
  text: JSON.stringify({ type: 'result', value: { summary: 'Nothing to save.' }, citations: [] }),
  toolCalls: [],
  finishReason: 'complete' as const,
});

function setup(replies: readonly ReturnType<typeof callFor>[], extra: Partial<Options> = {}) {
  const base = makeProvider([]).provider;
  const requests: LanguageModelRequest[] = [];
  const search = jest.fn();
  const authorize = jest.fn();
  const execute = jest.fn();
  const read: EvidenceSearchTool = {
    id: 'synthetic-read',
    description: 'Read synthetic records.',
    sourceKind: 'personal_record',
    execution: 'local_read_only',
    inputSchema: { type: 'object' },
    parseInput: () => ({}),
    search,
  };
  const save: LocalActionTool = {
    id: 'synthetic-save',
    version: '1',
    description: 'Save a synthetic statement.',
    inputSchema: { type: 'object' },
    parseInput: () => ({}),
    authorize,
    execute,
  };
  const provider = {
    ...base,
    capabilities: { ...base.capabilities, toolCalling: true },
    generate: async (request: LanguageModelRequest) => {
      requests.push(request);
      return replies[requests.length - 1]!;
    },
  };
  const defaults = workflowOptions(provider, {} as never);
  const options: Options = {
    ...defaults,
    execution: { ...defaults.execution, allowedScope: { sourceKinds: ['personal_record'] } },
    tools: [read],
    actions: [save],
    declaredResultTools: [bookmark],
    task: { ...defaults.task, isEvidenceIndependentResult: () => true },
    ...extra,
  };
  return { options, requests, search, authorize, execute };
}

test('a call returns the declared result, runs no handler and the model answers', async () => {
  const { options, requests, search, authorize, execute } = setup([callFor(bookmark.id), answer]);
  const onToolEvent = jest.fn();
  const result = await runMultiAgentWorkflow(options, { onToolEvent });
  expect(result).toMatchObject({ status: 'result', value: { summary: 'Nothing to save.' } });
  expect(requests[0]!.tools?.map((tool) => tool.name)).toEqual([
    'synthetic-read',
    'synthetic-save',
    bookmark.id,
  ]);
  expect(requests[1]!.messages.at(-1)).toEqual({
    role: 'tool',
    toolCallId: 'call-1',
    result: { ...bookmark.result, usableTools: ['synthetic-read', 'synthetic-save'] },
  });
  for (const handler of [search, authorize, execute]) expect(handler).not.toHaveBeenCalled();
  // The call itself asks no model, uses no read budget and commits nothing.
  expect(requests).toHaveLength(2);
  expect(result.checkpoint).toMatchObject({ modelCalls: 2, toolCalls: 0, committedAction: false });
  expect(onToolEvent).not.toHaveBeenCalled();
});

test('a read outside consent returns its declared result and the run continues', async () => {
  const uncovered = {
    id: 'synthetic-uncovered-read',
    description: 'Read synthetic memories.',
    inputSchema: { type: 'object' },
    result: { status: 'outside_consent' },
  } as const;
  const { options, requests, search } = setup([callFor(uncovered.id), answer], {
    declaredResultTools: [uncovered],
  });
  await expect(runMultiAgentWorkflow(options)).resolves.toMatchObject({ status: 'result' });
  expect(requests[1]!.messages.at(-1)).toEqual({
    role: 'tool',
    toolCallId: 'call-1',
    result: { status: 'outside_consent', usableTools: ['synthetic-read', 'synthetic-save'] },
  });
  expect(search).not.toHaveBeenCalled();
});

test('a listed read that this scope cannot run is not named', async () => {
  const { options, requests } = setup([callFor(bookmark.id), answer], { actions: [] });
  const [read] = options.tools;
  // The publication search cannot follow a time range.
  const search = {
    ...read!,
    id: 'europe-pmc-publication-search',
    sourceKind: 'external_medical' as const,
    execution: 'external_read_only' as const,
  };
  const execution = {
    ...options.execution,
    allowedScope: {
      sourceKinds: ['personal_record', 'external_medical'] as const,
      timeRange: {
        fromInclusive: '2026-01-01T00:00:00.000Z',
        toExclusive: '2026-01-02T00:00:00.000Z',
      },
    },
  };
  await runMultiAgentWorkflow({ ...options, execution, tools: [read!, search] });
  expect(requests[0]!.tools?.map(({ name }) => name)).toContain(search.id);
  expect(requests[1]!.messages.at(-1)).toMatchObject({
    result: { usableTools: ['synthetic-read'] },
  });
});

test('it works outside the scope that a real save needs', async () => {
  const { options } = setup([callFor(bookmark.id), answer], { actions: [] });
  const bounded = {
    ...options.execution,
    allowedScope: {
      sourceKinds: ['personal_record'] as const,
      timeRange: {
        fromInclusive: '2026-01-01T00:00:00.000Z',
        toExclusive: '2026-01-02T00:00:00.000Z',
      },
    },
  };
  await expect(runMultiAgentWorkflow({ ...options, execution: bounded })).resolves.toMatchObject({
    status: 'result',
  });
});

test('a required lookup stays required after the declared result', async () => {
  const { options, requests } = setup([callFor(bookmark.id), answer]);
  const task = { ...options.task, isEvidenceIndependentResult: undefined };
  await runMultiAgentWorkflow({ ...options, task });
  expect(requests.map((request) => request.toolChoice)).toEqual(['required', 'required']);
  // With no other tool there is nothing to require.
  const only = setup([answer], { tools: [], actions: [] });
  await runMultiAgentWorkflow({ ...only.options, task });
  expect(only.requests[0]!.tools).toHaveLength(1);
  expect(only.requests[0]!.toolChoice).toBeUndefined();
});

test('a repeated call identity is refused', async () => {
  const { options, requests } = setup([callFor(bookmark.id), callFor(bookmark.id), answer]);
  expect((await runMultiAgentWorkflow(options)).status).toBe('invalid_output');
  expect(requests).toHaveLength(2);
});

test('one ID cannot be both a real tool and a declared result', async () => {
  const { options, requests } = setup([answer]);
  for (const id of ['synthetic-read', 'synthetic-save'])
    expect(
      (await runMultiAgentWorkflow({ ...options, declaredResultTools: [{ ...bookmark, id }] }))
        .status,
    ).not.toBe('result');
  expect(requests).toHaveLength(0);
});

test('a declared result keeps a run on its local-read paths, an unbound or wider tool does not', () => {
  const { options } = setup([]);
  const local = (tools: Options['tools'], id: string) =>
    readsLocallyAtMost({ ...options, tools }, id);
  const [read] = options.tools;
  expect(local([read!], 'synthetic-read')).toBe(true);
  expect(local([read!], bookmark.id)).toBe(true);
  expect(local([read!], 'synthetic-save')).toBe(false);
  expect(local([{ ...read!, additionalModelCalls: 1 }], 'synthetic-read')).toBe(false);
});

test('a model approval pause after the declared result can resume', () => {
  const { options } = setup([]);
  const saved = {
    ...initialState(options),
    phase: 'revised_response' as const,
    modelCalls: 2,
    awaitingAuthorization: 'model-2',
  };
  const journaled = { ...options, operationJournal: { loadPrepared: jest.fn() } as never };
  expect(resumeState(saved, journaled)).toBeDefined();
  expect(resumeState(saved, { ...journaled, declaredResultTools: [] })).toBeUndefined();
});

test('a recap chunk continues with the declared result', async () => {
  const input = recapInput();
  const { options, generate } = extractionFixture(input);
  const final = foundOutput(input);
  generate.mockResolvedValueOnce(callFor(bookmark.id)).mockResolvedValue(
    providerSuccess({
      text: JSON.stringify(final),
      toolCalls: [],
      finishReason: 'complete' as const,
      structuredOutput: final as never,
    }),
  );
  const provider = {
    ...options.provider,
    capabilities: { ...options.provider.capabilities, toolCalling: true },
  };
  await expect(
    extractTranscriptRecap({ ...options, provider, declaredResultTools: [bookmark] }),
  ).resolves.toMatchObject({ status: 'result' });
  expect(generate).toHaveBeenCalledTimes(2);
  expect(generate.mock.calls[1]![0].messages.at(-1)).toEqual({
    role: 'tool',
    toolCallId: 'call-1',
    // The recap has no tool of its own here, so none can act.
    result: { ...bookmark.result, usableTools: [] },
  });
});
