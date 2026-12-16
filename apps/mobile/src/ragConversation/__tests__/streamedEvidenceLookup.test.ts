import { fixture } from '../testSupport/conversationEnvelopeFixtures';
import { runMultiAgentWorkflow } from '@orot/agent-runtime';
import { serializeAppleRequest } from '../../providers/apple/serializeRequest';
import {
  conversationTaskForRequest,
  freshCompactOrdinaryConversationTask,
} from '../compactOrdinaryConversation';
import { restoreConversationTask } from '../conversationTaskVersions';
import { freshConversationTask } from '../freshConversationTask';
import { operationJournalFixture } from '../../../../../packages/agent-runtime/__tests__/workflow-operation-journal-fixture';
import { streamedEvidenceFixture as setup } from '../testSupport/streamedEvidenceFixture';

test.each([undefined, 'conversation'] as const)(
  'cancels the first grounded generation and sends only the question and permitted read contract (entry %s)',
  async entryIntent => {
    const { run, fresh, events, requests, native, search, lookup, question } =
      setup();
    const task = conversationTaskForRequest({ ...fresh, entryIntent });
    const onTaskStreamEvent = jest.fn();
    const result = await runMultiAgentWorkflow(
      { ...run, task },
      { onTaskStreamEvent },
    );
    expect(events).toEqual(['kind', 'cancel', 'required']);
    const published = JSON.stringify(onTaskStreamEvent.mock.calls);
    expect(published).not.toContain('grounded');
    expect(native.cancelled).toHaveLength(1);
    expect(search).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('result');
    expect(result.checkpoint).toMatchObject({ modelCalls: 3, toolCalls: 1 });
    expect(requests).toHaveLength(3);
    const [first, required, final] = requests.map(request =>
      serializeAppleRequest(request),
    );
    const schema = first?.nativeResponseSchema;
    expect(
      schema?.kind === 'object' &&
        schema.properties.slice(0, 2).map(field => field.name),
    ).toEqual(['type', 'value']);
    const value =
      schema?.kind === 'object' &&
      schema.properties.find(field => field.name === 'value')?.schema;
    expect(
      value &&
        value.kind === 'object' &&
        value.properties.slice(0, 2).map(field => field.name),
    ).toEqual(['answerKind', 'answer']);
    expect(requests[1]).not.toHaveProperty('responseFormat');
    expect(required?.nativeResponseSchema).toBeUndefined();
    expect(required?.nativeToolChoice).toBe('required');
    expect(required?.nativeTools).toEqual(first?.nativeTools);
    expect(required?.prompt).toBe('user: ' + question);
    expect(required?.instructions).not.toMatch(
      /answerKind|a2uiFrames|Research planning|type=result/u,
    );
    expect(required?.maxOutputTokens).toBe(first?.maxOutputTokens);
    expect(final?.nativeToolCalls).toEqual([lookup]);
    expect(final?.nativeResponseSchema).toBeDefined();
  },
);

test.each(['conversation', 'direct'] as const)(
  'keeps the %s path unchanged',
  async mode => {
    const { run, requests, events, search } = setup(mode);
    const result = await runMultiAgentWorkflow(run, {
      onTaskStreamEvent: jest.fn(),
    });
    expect(result.status).toBe('result');
    const reads = mode === 'direct' ? 1 : 0;
    expect(result.checkpoint).toMatchObject({
      modelCalls: reads + 1,
      toolCalls: reads,
    });
    expect(search).toHaveBeenCalledTimes(reads);
    expect(requests).toHaveLength(reads + 1);
    expect(requests.find(r => r.toolChoice === 'required')).toBeUndefined();
    expect(events).toEqual(reads ? [] : ['kind', 'answer']);
  },
);

test('leaves the stream alone when the lookup and final answer cannot both fit', async () => {
  const { run, events, requests, search } = setup();
  const result = await runMultiAgentWorkflow(
    {
      ...run,
      execution: {
        ...run.execution,
        budget: { ...run.execution.budget, maxModelCalls: 2 },
      },
    },
    { onTaskStreamEvent: jest.fn() },
  );
  expect(events).toEqual(['kind', 'answer']);
  expect(requests).toHaveLength(1);
  expect(search).not.toHaveBeenCalled();
  expect(result.status).not.toBe('result');
});

test('does not cancel when no read tool is available', async () => {
  const { run, events, requests, search } = setup();
  await runMultiAgentWorkflow(
    { ...run, tools: [] },
    { onTaskStreamEvent: jest.fn() },
  );
  expect(requests).toHaveLength(1);
  expect(events).toEqual(['kind', 'answer']);
  expect(search).not.toHaveBeenCalled();
});

test.each([false, true])(
  'retains the full response and retry for saved runs (remote %s)',
  async remote => {
    const { run, events, requests } = setup('grounded', remote);
    const task = restoreConversationTask(freshConversationTask)!;
    expect(task).toBe(freshConversationTask);
    const result = await runMultiAgentWorkflow(
      { ...run, task },
      { onTaskStreamEvent: jest.fn() },
    );
    expect(events).toEqual(['kind', 'answer', 'required']);
    expect(result.status).toBe('result');
    expect(requests[1]?.responseFormat).toEqual(requests[0]?.responseFormat);
    expect(requests[1]?.messages).toEqual(requests[0]?.messages);
  },
);

test('fresh ordinary routes select replayable versions without rewriting saved prompts', () => {
  const { fresh } = setup();
  const ordinary = conversationTaskForRequest(fresh);
  expect(
    conversationTaskForRequest({ ...fresh, authoredCurrentRequest: undefined }),
  ).toBe(ordinary);
  const other = { ...fixture().options, authoredCurrentRequest: true };
  expect(conversationTaskForRequest(other)).toBe(freshConversationTask);
  expect(
    conversationTaskForRequest({ ...other, entryIntent: 'conversation' }),
  ).toBe(freshCompactOrdinaryConversationTask);
  expect(
    conversationTaskForRequest({ ...fresh, entryIntent: 'visit-questions' }),
  ).toBe(freshConversationTask);
  const compact = conversationTaskForRequest({
    ...fresh,
    entryIntent: 'conversation',
  });
  for (const [current, previous] of [
    [ordinary, freshConversationTask],
    [compact, freshCompactOrdinaryConversationTask],
  ] as const) {
    expect(current.taskVersion).not.toBe(previous.taskVersion);
    expect(current.systemPrompt).toContain(previous.systemPrompt);
    expect(current.systemPrompt).toContain('answerKind before answer');
    expect(restoreConversationTask(previous)).toBe(previous);
    expect(restoreConversationTask(current)).toBe(current);
    expect(previous.requiredEvidenceLookupMessages).toBeUndefined();
  }
});

test('scopes the health overview fallback to the actual read contract', () => {
  const { run, question: request } = setup();
  const lookup = run.task.requiredEvidenceLookupMessages!;
  const hint = (...toolNames: string[]) =>
    JSON.stringify(lookup({ request, toolNames }));
  const health = 'local-health-context';
  const overview = 'view=health_overview';
  expect(hint(health)).toContain(health);
  expect(hint(health)).toContain('topics and detail=summary');
  expect(hint(health)).toContain('Omit days and window by default');
  expect(hint(health)).not.toContain(overview);
  expect(hint(health, 'local-personal-records')).toContain(overview);
  expect(hint('search_records')).not.toContain(health);
});

test('only a closed grounded value in the result envelope selects a read', () => {
  const { run } = setup();
  const check = run.task.requiresEvidenceFromStream!;
  for (const raw of [
    '{"type":"result","value":{"answerKind":"grounded',
    '{"type":"result","value":{"answerKind":"grounded_more"',
    '{"type":"result","value":{"answerKind":"prior_output"',
    '{"type":"request_evidence","value":{"answerKind":"grounded"',
    '{"type":"result","other":{"answerKind":"grounded"',
    '{"type":"result","value":{"answer":"grounded"',
    '{"type":"result","value":{"answer":"first","answerKind":"grounded"',
    '{"type":"result","value":{"answer":{},"answerKind":"grounded"',
  ])
    expect(check(raw)).toBe(false);
  expect(check('{"type":"result", "value": {"answerKind": "grounded"')).toBe(
    true,
  );
});

test('an abort at the discriminator stops the run and never starts a read', async () => {
  const controller = new AbortController();
  const { run, requests, search } = setup('grounded', false, () =>
    controller.abort(),
  );
  const outcome = await runMultiAgentWorkflow(run, {
    signal: controller.signal,
  });
  expect(outcome.status).toBe('cancelled');
  expect(requests).toHaveLength(1);
  expect(search).not.toHaveBeenCalled();
});

test('does not interrupt an answer when there is already checked evidence', async () => {
  const { run, events, requests, search } = setup();
  const { batch } = await fixture().options.loadCurrentEvidence(
    '합성',
    new AbortController().signal,
  );
  await runMultiAgentWorkflow(
    {
      ...run,
      initialEvidence: batch,
      execution: {
        ...run.execution,
        allowedScope: { sourceKinds: ['external_medical', 'personal_record'] },
      },
    },
    { onTaskStreamEvent: jest.fn() },
  );
  expect(events).toEqual(['kind', 'answer']);
  expect(requests).toHaveLength(1);
  expect(search).not.toHaveBeenCalled();
});

test.each([false, true])(
  'journals a content-free lookup decision (verified %s)',
  async verified => {
    const { run, requests } = setup();
    const { journal, records } = operationJournalFixture();
    const result = await runMultiAgentWorkflow({
      ...run,
      operationJournal: journal,
      journalVerifiedModelDecisions: verified,
    });
    expect(result.status).toBe('result');
    const first = records.get('model-1:call-1')?.state;
    if (first?.status !== 'completed')
      throw new Error('Missing first decision');
    expect(JSON.parse(first.result)).toMatchObject(
      verified
        ? { verifiedModelDecision: 'require_evidence' }
        : { resumeWithRequiredEvidence: true, response: { text: '' } },
    );
    expect(first.result).not.toContain('grounded');
    expect(requests).toHaveLength(3);
  },
);
