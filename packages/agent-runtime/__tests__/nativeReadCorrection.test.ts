import { callModelWithEvidenceFreshness } from '../src/multiAgent/modelCallFreshness';
import { toLangChainMessages } from '../src/langchain/messages';
import { canonicalJson } from '../src/multiAgent/protocol';
import { preparePrivateOperationContext } from '../src/multiAgent/workflowPrivateContext';
import { operationJournalFixture } from './workflow-operation-journal-fixture';
import { fixture, response, rejected } from './nativeReadCorrectionFixture';

jest.mock('../src/multiAgent/modelCallFreshness', () => ({
  callModelWithEvidenceFreshness: jest.fn(),
}));

const call = jest.mocked(callModelWithEvidenceFreshness);
beforeEach(() => call.mockReset());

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

test.each([true, false])(
  'authorization resume remembers the one extra reply request (used = %s)',
  async (used) => {
    const { journal } = operationJournalFixture();
    const { context, state } = fixture();
    const options = { ...context.options, operationJournal: journal };
    const paused = { ...context, options, ...(used && { extraReplyRequestUsed: true }) };
    expect(await preparePrivateOperationContext(paused, state, 'read')).toBe(true);
    const resumed = Object.assign(fixture().context, { options });
    const waiting = { ...state, awaitingAuthorization: 'read' };
    expect(await preparePrivateOperationContext(resumed, waiting, 'read')).toBe(true);
    expect(resumed.extraReplyRequestUsed).toBe(used || undefined);
  },
);

test('protected authorization resume restores a checked read terminal without opening competing tools', async () => {
  const { journal, records } = operationJournalFixture();
  const { context, state } = fixture();
  const options = {
    ...context.options,
    task: { ...context.options.task, nativeEvidenceProgress: 'until_unchanged' as const },
    operationJournal: journal,
  };
  const observation = canonicalJson([
    options.tools[0]!.id,
    [],
    [
      {
        sourceKind: options.tools[0]!.sourceKind,
        searchedSourceIds: [],
        gaps: [],
        truncated: false,
        resultLimit: 1,
        returnedCount: 0,
        ...(options.execution.allowedScope.timeRange
          ? { requestedTimeRange: options.execution.allowedScope.timeRange }
          : {}),
      },
    ],
    [],
  ]);
  const paused = {
    ...context,
    options,
    finalizeAfterUnchangedRead: true as const,
    lastCheckedNativeObservation: observation,
    checkedNativeObservations: new Set([observation]),
    nativeToolMessages: toLangChainMessages([
      { role: 'assistant', content: '', toolCalls: response('same', 'terminal-read').toolCalls },
      {
        role: 'tool',
        toolCallId: 'terminal-read',
        result: {
          status: 'unchanged',
          reason: 'The checked evidence and coverage did not advance.',
        },
      },
    ]),
  };
  const boundary = { ...state, toolCalls: 2, phase: 'revised_response' as const };
  expect(await preparePrivateOperationContext(paused, boundary, 'final')).toBe(true);
  const resumed = fixture();
  expect(
    await preparePrivateOperationContext(
      Object.assign(resumed.context, { options }),
      { ...boundary, awaitingAuthorization: 'final' },
      'final',
    ),
  ).toBe(true);
  expect(resumed.context.finalizeAfterUnchangedRead).toBe(true);
  expect(resumed.context.lastCheckedNativeObservation).toBe(observation);
  expect(resumed.context.checkedNativeObservations).toEqual(new Set([observation]));
  expect(records.get('final:context')?.input).toContain('"terminal-read"');
});

test('an app-owned report corrects a later lookup only after another completed read', async () => {
  const run = fixture();
  Object.assign(run.context.options.task, { correctUntilUnchanged: true });
  call.mockResolvedValueOnce({ status: 'response', response: response('same') });
  await expect(run.consume()).resolves.toMatchObject({ phase: 'evidence_search' });
  // Nothing was read since the correction: the same request must not be sent again.
  await expect(run.consume(response('', 'third'))).resolves.toMatchObject({ terminal: true });
  expect(call).toHaveBeenCalledTimes(1);
  run.context.outcome = undefined;
  call.mockResolvedValueOnce({ status: 'response', response: response('same', 'fifth') });
  const budget = { ...run.state.budget, executionLimits: 'unbounded' as const };
  await expect(
    run.consume(response('', 'fourth'), { toolCalls: 1, budget }),
  ).resolves.toMatchObject({ phase: 'evidence_search' });
  expect(call).toHaveBeenCalledTimes(2);
});
