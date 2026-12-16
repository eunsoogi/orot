import type { LanguageModelRequest, LanguageModelResponse } from '@orot/model-runtime';
import type { RuntimeContext } from '../src/multiAgent/runtimeContext';
import type { WorkflowState } from '../src/multiAgent/state';
import { consumeNativeToolCall } from '../src/multiAgent/nativeTools';
import { callModelWithEvidenceFreshness } from '../src/multiAgent/modelCallFreshness';
import { toLangChainMessages } from '../src/langchain/messages';
import { preparePrivateOperationContext } from '../src/multiAgent/workflowPrivateContext';
import { operationJournalFixture } from './workflow-operation-journal-fixture';
import { boundedSearchFixture } from './multiAgent-standard-search-fixtures';

jest.mock('../src/multiAgent/modelCallFreshness', () => ({
  callModelWithEvidenceFreshness: jest.fn(),
}));

const call = jest.mocked(callModelWithEvidenceFreshness);
const original: LanguageModelRequest = {
  messages: [
    { role: 'system', content: 'private prior messages' },
    { role: 'user', content: 'private evidence and instructions' },
  ],
  responseFormat: { name: 'private_result', schema: { type: 'object' } },
};
const response = (
  query: string,
  id = 'second',
  name = 'search_records',
): LanguageModelResponse => ({
  text: 'untrusted preview',
  finishReason: 'tool_calls',
  toolCalls: [{ name, id, arguments: { query } }],
});
const rejected = response('   ', 'first');
beforeEach(() => call.mockReset());

function fixture(remote = false, denied = false) {
  const run = boundedSearchFixture(true);
  const { execution, provider } = run.options;
  const controller = new AbortController();
  const onNativeToolDenial = jest.fn();
  const onTaskStreamEvent = jest.fn();
  const check = jest.fn((input) => input.query === 'same');
  const tool = { ...run.options.tools[0]!, nativeArgumentCorrection: () => check };
  const context: RuntimeContext<{ summary: string }> = {
    options: {
      ...run.options,
      request: 'Read the synthetic entry.',
      onNativeToolDenial,
      execution: {
        ...execution,
        remoteProcessing: remote,
        allowedScope: denied ? { sourceKinds: ['external_medical'] } : execution.allowedScope,
      },
      provider: {
        ...provider,
        capabilities: { ...provider.capabilities, processing: remote ? 'remote' : 'on-device' },
      },
      tools: [tool],
    },
    signal: controller.signal,
    timedOut: () => false,
    onTaskStreamEvent,
    currentEvidence: run.options.initialEvidence,
  };
  const state = {
    modelCalls: 1,
    toolCalls: 0,
    evidenceReferences: [],
    budget: execution.budget,
  } as unknown as WorkflowState;
  const consume = (reply = rejected, changes: Partial<WorkflowState> = {}) =>
    consumeNativeToolCall(context, { ...state, ...changes }, reply, false, original);
  return { consume, context, controller, check, state, onNativeToolDenial, onTaskStreamEvent };
}

test.each([false, true])(
  'one correction uses one slot and no preview (remote = %s)',
  async (remote) => {
    const run = fixture(remote);
    call.mockResolvedValueOnce({ status: 'response', response: response('same') });
    await expect(run.consume()).resolves.toMatchObject({
      modelCalls: 2,
      phase: 'evidence_search',
      selectedToolId: 'search_records',
    });
    expect(run.context.pendingNativeToolCallId).toBe('second');
    expect(run.context.researchInput).toEqual({ query: 'same' });
    expect(run.check).toHaveBeenCalledWith({ query: 'same' });
    expect(run.onNativeToolDenial.mock.calls).toEqual([['arguments_rejected']]);
    expect(run.onTaskStreamEvent).not.toHaveBeenCalled();
    const request = call.mock.calls[0]![1];
    expect(request.tools?.map((tool) => tool.name)).toEqual(['search_records']);
    expect(request.toolChoice).toBe('required');
    expect(request.messages).toEqual([
      { role: 'system', content: expect.stringContaining('Invalid lookup arguments.') },
      { role: 'user', content: run.context.options.request },
    ]);
    expect(request.responseFormat).toBeUndefined();
    expect(JSON.stringify(request)).not.toMatch(/untrusted preview|private|first/);
    expect(JSON.stringify(run.context.nativeToolMessages)).not.toContain('first');
    await expect(run.consume(response('', 'later'))).resolves.toMatchObject({ terminal: true });
    expect(call).toHaveBeenCalledTimes(1);
  },
);

test.each([
  ['another bad call', response('')],
  ['another scope', response('changed')],
  ['another tool', response('same', 'second', 'write-record')],
  ['reused identity', response('same', 'first')],
  [
    'multiple calls',
    { ...rejected, toolCalls: [...response('same').toolCalls, ...rejected.toolCalls] },
  ],
  ['unsupported answer', { ...rejected, toolCalls: [] }],
] as const)('cannot publish or dispatch %s', async (_, correction) => {
  const run = fixture();
  call.mockResolvedValueOnce({ status: 'response', response: correction });
  await expect(run.consume()).resolves.toMatchObject({ modelCalls: 2, terminal: true });
  expect(call).toHaveBeenCalledTimes(1);
  expect(run.context.outcome?.status).toBe('invalid_output');
  expect(run.context.researchInput).toBeUndefined();
  expect(run.onTaskStreamEvent).not.toHaveBeenCalled();
});

test.each(['denied', 'unknown', 'ambiguous', 'no answer slot', 'no tool slot', 'too large'])(
  'skips correction when %s',
  async (reason) => {
    const run = fixture(true, reason === 'denied');
    const reply =
      reason === 'unknown'
        ? response('', 'id', 'unknown')
        : reason === 'ambiguous'
          ? { ...rejected, toolCalls: [...rejected.toolCalls, ...rejected.toolCalls] }
          : rejected;
    const budget = {
      ...run.state.budget,
      ...(reason === 'no answer slot' && { maxModelCalls: 2 }),
      ...(reason === 'too large' && { maxPayloadBytes: 4 }),
    };
    await expect(
      run.consume(reply, { budget, toolCalls: reason === 'no tool slot' ? 1 : 0 }),
    ).resolves.toMatchObject({ terminal: true });
    expect(call).not.toHaveBeenCalled();
    expect(run.context.researchInput).toBeUndefined();
  },
);

test.each(['before', 'during'])('Stop %s correction prevents a lookup', async (when) => {
  const run = fixture(true);
  if (when === 'before') run.controller.abort();
  call.mockImplementationOnce(async () => {
    run.controller.abort();
    return { status: 'response', response: response('same') };
  });
  await expect(run.consume()).resolves.toMatchObject({ terminal: true });
  expect(run.context.outcome?.status).toBe('cancelled');
  expect(call).toHaveBeenCalledTimes(when === 'before' ? 0 : 1);
  expect(run.context.researchInput).toBeUndefined();
});

test('correction does not submit a previous completed handoff a second time', async () => {
  const run = fixture();
  run.context.nativeToolMessages = toLangChainMessages([
    { role: 'assistant', content: '', toolCalls: response('older', 'old').toolCalls },
    { role: 'tool', toolCallId: 'old', result: { evidence: 'already consumed' } },
  ]);
  call.mockResolvedValueOnce({ status: 'response', response: response('same') });
  await expect(run.consume()).resolves.toMatchObject({ phase: 'evidence_search' });
  const revised = call.mock.calls[0]![1];
  expect(revised.messages).toContainEqual({ role: 'user', content: run.context.options.request });
  expect(
    revised.messages.some(
      (m) => m.role === 'tool' || (m.role === 'assistant' && m.toolCalls?.length),
    ),
  ).toBe(false);
  expect(run.context.nativeToolMessages).toHaveLength(3);
  expect(run.context.pendingNativeToolCallId).toBe('second');
});

test.each([true, false])(
  'authorization resume preserves the correction limit (used = %s)',
  async (used) => {
    const { journal, records } = operationJournalFixture();
    const { context, state } = fixture();
    const options = { ...context.options, operationJournal: journal };
    const paused = { ...context, options, ...(used && { nativeArgumentCorrectionUsed: true }) };
    expect(await preparePrivateOperationContext(paused, state, 'read')).toBe(true);
    if (!used)
      expect(records.get('read:context')?.input).not.toContain('nativeArgumentCorrectionUsed');
    const resumed = fixture();
    expect(
      await preparePrivateOperationContext(
        Object.assign(resumed.context, { options }),
        { ...state, awaitingAuthorization: 'read' },
        'read',
      ),
    ).toBe(true);
    call.mockResolvedValueOnce({ status: 'response', response: response('same') });
    await resumed.consume();
    expect(call).toHaveBeenCalledTimes(used ? 0 : 1);
  },
);
