import {
  runMultiAgentWorkflow,
  type OutboundProcessingRequest,
} from '@orot/agent-runtime';
import {
  providerSuccess,
  type LanguageModelProvider,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { operationJournalFixture } from '../../../../../packages/agent-runtime/__tests__/workflow-operation-journal-fixture';
import { restoreConversationTask } from '../conversationTaskVersions';
import { freshConversationTask } from '../freshConversationTask';
import { orderedAdapter } from '../testSupport/orderedEvidenceAdapters';
import {
  discarded,
  evidenceWorkflow,
  lookup,
  reply,
  streamedEvidenceFixture,
} from '../testSupport/streamedEvidenceFixture';

test.each(['grounded', 'reversed'] as const)(
  'replays the exact approved lookup shape after refusing the second grant (%s)',
  async mode => {
    const f = orderedAdapter('anthropic-api', mode);
    const { journal, records } = operationJournalFixture();
    let granted = false;
    const authorize = jest.fn(async ({ payload }: OutboundProcessingRequest) =>
      !granted && payload.toolChoice === 'required'
        ? ('renewal_required' as const)
        : ('authorized' as const),
    );
    const options = {
      ...f.run,
      consent: { authorize },
      operationJournal: journal,
      journalVerifiedModelDecisions: true,
    };
    const paused = await runMultiAgentWorkflow(options, {
      onTaskStreamEvent: jest.fn(),
    });
    expect(paused.status).toBe('consent_required');
    expect(f.requests).toHaveLength(1);
    expect(f.search).not.toHaveBeenCalled();
    expect(f.cancelled).toHaveLength(mode === 'grounded' ? 1 : 0);
    expect(records.get('model-1:call-1')?.state).toMatchObject({
      status: 'completed',
      result: expect.stringContaining(
        mode === 'grounded' ? 'require_evidence' : 'require_full_lookup',
      ),
    });
    expect(JSON.stringify([...records.values()])).not.toContain(discarded);
    const second = authorize.mock.calls[1]![0];
    expect(second.allowedScope).toEqual(f.run.execution.allowedScope);
    expect(second.payload.toolChoice).toBe('required');
    expect(Boolean(second.payload.responseFormat)).toBe(mode === 'reversed');
    granted = true;
    const resumed = await runMultiAgentWorkflow(
      {
        ...options,
        task: restoreConversationTask(options.task)!,
      },
      { onTaskStreamEvent: jest.fn() },
    );
    expect(resumed.status).toBe('result');
    expect(f.requests).toHaveLength(3);
    expect(f.search).toHaveBeenCalledTimes(1);
    expect(authorize.mock.calls[2]![0].payload).toEqual(second.payload);
    expect(f.requests[1]).toEqual(second.payload);
    expect(f.cancelled).toHaveLength(mode === 'grounded' ? 1 : 0);
  },
);

test('Stop while preparing the lookup wins over the cancelled request and its late tool packet', async () => {
  const f = orderedAdapter('gemini-api');
  const controller = new AbortController();
  const outcome = await runMultiAgentWorkflow(f.run, {
    signal: controller.signal,
    async beforeTaskStream({ request }) {
      if (request.toolChoice === 'required') controller.abort();
    },
  });
  expect(outcome.status).toBe('cancelled');
  expect(f.cancelled).toEqual([f.streamIds[0]]);
  expect(f.requests).toHaveLength(1);
  expect(f.search).not.toHaveBeenCalled();
});

test('revocation at the discriminator starts no lookup or follow-on request', async () => {
  let revoke = () => {};
  const f = streamedEvidenceFixture('grounded', true, () => revoke());
  const result = await runMultiAgentWorkflow({
    ...f.run,
    consent: {
      ...f.run.consent,
      subscribeAuthorizationInvalidation(_request, listener) {
        revoke = listener;
        return () => {};
      },
    },
  });
  expect(result.status).toBe('consent_required');
  expect(f.native.cancelled).toEqual([f.streamIds[0]]);
  expect(f.requests).toHaveLength(1);
  expect(f.search).not.toHaveBeenCalled();
});

test.each(['scope', 'budget'] as const)(
  'does not interrupt without an eligible read and answer (%s)',
  async reason => {
    const f = streamedEvidenceFixture('grounded', true);
    const { execution } = f.run;
    const result = await runMultiAgentWorkflow(
      {
        ...f.run,
        execution: {
          ...execution,
          ...(reason === 'scope'
            ? { allowedScope: { sourceKinds: ['external_medical'] as const } }
            : { budget: { ...execution.budget, maxModelCalls: 2 } }),
        },
      },
      { onTaskStreamEvent: jest.fn() },
    );
    expect(result.status).not.toBe('result');
    // An out-of-scope tool invalidates the workflow before dispatch.
    expect(f.events).toEqual(reason === 'scope' ? [] : ['kind', 'answer']);
    expect(f.requests).toHaveLength(reason === 'scope' ? 0 : 1);
    expect(f.search).not.toHaveBeenCalled();
  },
);

test('a first-turn write remains available but cannot be forced as a required read', async () => {
  const f = orderedAdapter('gemini-api');
  const action = {
    id: 'save-note',
    version: '1',
    description: 'Save an approved note',
    inputSchema: { type: 'object' },
    parseInput: () => ({}),
    authorize: jest.fn(async () => false),
    execute: jest.fn(),
  };
  const result = await runMultiAgentWorkflow(
    {
      ...f.run,
      execution: {
        ...f.run.execution,
        allowedScope: { sourceKinds: ['personal_record'] },
      },
      actions: [action],
    },
    { onTaskStreamEvent: jest.fn() },
  );
  expect(result.status).toBe('result');
  expect(f.requests[0]?.tools?.map(tool => tool.name)).toContain(action.id);
  expect(f.requests[1]?.tools?.map(tool => tool.name)).toEqual([lookup.name]);
  expect(action.authorize).not.toHaveBeenCalled();
  expect(action.execute).not.toHaveBeenCalled();
});

test('a rewritten native snapshot cannot authorize an early lookup', async () => {
  const f = streamedEvidenceFixture('grounded', true);
  const source = f.bridge.stream;
  f.bridge.stream = async function* (...args) {
    yield { type: 'snapshot', text: 'not JSON' };
    yield* source(...args);
  };
  const result = await runMultiAgentWorkflow(f.run, {
    onTaskStreamEvent: jest.fn(),
  });
  expect(result.status).toBe('result');
  expect(f.events).toEqual(['kind', 'answer', 'required']);
  expect(f.native.cancelled).toEqual([]);
  expect(f.requests[1]).toEqual({ ...f.requests[0], toolChoice: 'required' });
});

test('a non-streaming provider finishes the answer and uses the original complete request', async () => {
  const { run } = streamedEvidenceFixture('grounded', true);
  const requests: LanguageModelRequest[] = [];
  const provider: LanguageModelProvider = {
    kind: 'language-model',
    id: 'synthetic-no-stream',
    displayName: 'Synthetic',
    capabilities: { ...run.provider.capabilities, streaming: false },
    async generate(request) {
      requests.push(request);
      return providerSuccess(
        request.toolChoice
          ? {
              text: '',
              toolCalls: [lookup],
              finishReason: 'tool_calls' as const,
            }
          : reply('grounded', requests.length > 1 ? ['evidence'] : []),
      );
    },
  };
  const f = evidenceWorkflow(provider, 'grounded', true);
  expect(f.run.task).toBe(freshConversationTask);
  const outcome = await runMultiAgentWorkflow(f.run, {
    onTaskStreamEvent: jest.fn(),
  });
  expect(outcome).toMatchObject({
    status: 'result',
    value: { answer: '합성 답변이에요.' },
    checkpoint: { modelCalls: 3, toolCalls: 1 },
  });
  expect(requests).toHaveLength(3);
  expect(requests[1]).toEqual({ ...requests[0], toolChoice: 'required' });
});

test.each(['84', '85', '88', '89'])(
  'restores the old prompt and fallback behavior for v%s',
  async taskVersion => {
    const f = streamedEvidenceFixture('unreadable');
    const task = restoreConversationTask({
      taskType: f.run.task.taskType,
      taskVersion,
    })!;
    expect(task.taskVersion).toBe(taskVersion);
    expect(task.systemPrompt).not.toContain('answerKind before answer');
    expect(task.requiresEvidenceFromStream).toBeDefined();
    const result = await runMultiAgentWorkflow(
      { ...f.run, task },
      { onTaskStreamEvent: jest.fn() },
    );
    expect(result.status).toBe('result');
    expect(f.events).toEqual(['kind', 'answer', 'required']);
    expect(f.requests[1]).not.toHaveProperty('responseFormat');
  },
);
