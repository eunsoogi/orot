import { runMultiAgentWorkflow } from '../src';
import { resumeState, initialState } from '../src/multiAgent/workflowSupport';
import { item, localActionFixture } from './multiAgent-local-action-fixture';

test('a real native model tool call goes through separate authorization and action nodes', async () => {
  const { options, authorize, execute, requests } = localActionFixture();
  const result = await runMultiAgentWorkflow(options);
  if (result.status !== 'result') throw new Error(JSON.stringify(result));
  expect(authorize).toHaveBeenCalledTimes(1);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(requests[0].tools?.map((tool) => tool.name)).toContain('save-history');
  expect(requests[1].messages).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        role: 'tool',
        toolCallId: 'action-call',
        result: { status: 'saved', evidenceIds: ['saved-note'] },
      }),
    ]),
  );
  expect(result.checkpoint.actionContract).toContain('save-history');
});

test('a denied action never reaches mutation or a success answer', async () => {
  const { options, execute, requests } = localActionFixture(false);
  expect((await runMultiAgentWorkflow(options)).status).toBe('consent_required');
  expect(execute).not.toHaveBeenCalled();
  expect(requests).toHaveLength(1);
});

test('unknown dispatch fails closed and is not retried', async () => {
  const { options, execute } = localActionFixture();
  execute.mockRejectedValue(new Error('Unknown commit outcome'));
  expect((await runMultiAgentWorkflow(options)).status).toBe('unavailable');
  expect(execute).toHaveBeenCalledTimes(1);
});

test('old action contracts and pending actions cannot resume as fresh work', () => {
  const { options } = localActionFixture();
  const saved = initialState(options);
  expect(resumeState({ ...saved, actionContract: undefined }, options)).toBeUndefined();
  expect(resumeState({ ...saved, actionContract: 'old' }, options)).toBeUndefined();
  expect(
    resumeState(
      {
        ...saved,
        phase: 'local_action',
        toolCalls: 1,
        pendingOperation: { kind: 'tool', operationKey: 'tool:1' },
      },
      options,
    ),
  ).toBeUndefined();
  expect(resumeState(saved, options)).toBeDefined();
});

test('live-only release fences committed action resumes but leaves read-only safe boundaries resumable', () => {
  const { options } = localActionFixture();
  const state = {
    ...initialState(options),
    phase: 'revised_response' as const,
    toolCalls: 1,
    modelCalls: 1,
    evidenceReferences: [{ ...item, content: undefined }],
    selectedToolId: undefined,
    pendingOperation: undefined,
  };
  expect(resumeState({ ...state, committedAction: false }, options)).toBeDefined();
  expect(resumeState({ ...state, committedAction: true }, options)).toBeUndefined();
});

test('answer-first preserves an authorized local action while deferring optional reads', async () => {
  const f = localActionFixture();
  const result = await runMultiAgentWorkflow({
    ...f.options,
    declaredResultTools: [
      {
        id: 'unbound-reader',
        description: 'Read',
        inputSchema: { type: 'object' },
        result: { status: 'nothing_to_act_on', reason: 'no_record' },
      },
      {
        id: 'unbound-save',
        description: 'Save',
        inputSchema: { type: 'object' },
        result: { status: 'nothing_to_act_on', reason: 'no_report' },
      },
    ],
    task: {
      ...f.options.task,
      initialNativeToolMode: 'answer-first',
      initialReadOnlyDeclaredToolIds: ['unbound-reader'],
      isEvidenceIndependentResult: () => false,
    },
  });
  expect(result.status).toBe('result');
  expect(f.requests[0]?.tools?.map((t) => t.name)).toEqual([f.action.id, 'unbound-save']);
  expect(f.authorize).toHaveBeenCalledTimes(1);
  expect(f.execute).toHaveBeenCalledTimes(1);
});

test('bound-actions first offer retains actual authorization but no unbound no-op', async () => {
  const f = localActionFixture();
  const result = await runMultiAgentWorkflow({
    ...f.options,
    declaredResultTools: [
      {
        id: 'unbound-reader',
        description: 'Read',
        inputSchema: { type: 'object' },
        result: { status: 'nothing_to_act_on', reason: 'no_record' },
      },
      {
        id: 'unbound-save',
        description: 'Save',
        inputSchema: { type: 'object' },
        result: { status: 'nothing_to_act_on', reason: 'no_report' },
      },
    ],
    task: {
      ...f.options.task,
      initialNativeToolMode: 'answer-first',
      initialReadOnlyDeclaredToolIds: ['unbound-reader'],
      initialBoundActionsOnly: true,
      isEvidenceIndependentResult: () => false,
    },
  });
  expect(result.status).toBe('result');
  expect(f.requests[0]?.tools?.map((t) => t.name)).toEqual([f.action.id]);
  expect(f.authorize).toHaveBeenCalledTimes(1);
  expect(f.execute).toHaveBeenCalledTimes(1);
});
