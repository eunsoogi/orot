import { createMultiAgentPauseController, runMultiAgentWorkflow } from '../src';
import { toolApprovalFixture as fixture } from './tool-approval-fixture';

test('external query approval pauses with zero search and restores the exact native tool handoff', async () => {
  const f = fixture('tool');
  const first = await runMultiAgentWorkflow(f.options, { config: f.config, pause: f.pause });
  expect(first).toMatchObject({ status: 'paused' });
  expect(first.checkpoint.awaitingAuthorization).toBe('tool-1');
  expect(first.status === 'paused' && first.pauseReason).toBeUndefined();
  expect(f.search).not.toHaveBeenCalled();
  const second = await runMultiAgentWorkflow(f.options, {
    config: f.config,
    pause: createMultiAgentPauseController(),
  });
  expect(second.status).toBe('result');
  expect(f.search).toHaveBeenCalledTimes(1);
  expect(f.requests).toHaveLength(2);
  expect(f.externalConsent.authorize).toHaveBeenCalledTimes(2);
  expect(f.requests[1]!.messages.filter((message) => message.role === 'tool')).toEqual([
    expect.objectContaining({ toolCallId: 'synthetic-call' }),
  ]);
});

test('model approval after a completed native tool restores history without searching again', async () => {
  const f = fixture('model');
  const first = await runMultiAgentWorkflow(f.options, { config: f.config, pause: f.pause });
  expect(first).toMatchObject({ status: 'paused' });
  expect(first.checkpoint.awaitingAuthorization).toBe('model-2');
  expect(first.status === 'paused' && first.pauseReason).toBeUndefined();
  expect(f.search).toHaveBeenCalledTimes(1);
  const second = await runMultiAgentWorkflow(f.options, {
    config: f.config,
    pause: createMultiAgentPauseController(),
  });
  expect(second.status).toBe('result');
  expect(f.search).toHaveBeenCalledTimes(1);
  expect(f.externalConsent.authorize).toHaveBeenCalledTimes(1);
  expect(f.requests).toHaveLength(2);
  expect(f.requests[1]!.messages.filter((message) => message.role === 'tool')).toHaveLength(1);
});

test('an uncertain external-search dispatch intent is not retried after a saved approval pause', async () => {
  const f = fixture('tool');
  expect(
    (await runMultiAgentWorkflow(f.options, { config: f.config, pause: f.pause })).status,
  ).toBe('paused');
  f.records.get('tool-1:search')!.state = { status: 'pending' };
  const result = await runMultiAgentWorkflow(f.options, {
    config: f.config,
    pause: createMultiAgentPauseController(),
  });
  expect(result.status).toBe('unavailable');
  expect(f.search).not.toHaveBeenCalled();
  expect(f.externalConsent.authorize).toHaveBeenCalledTimes(1);
});

test('a changed source blocks query continuation before a second approval or network dispatch', async () => {
  const f = fixture('model');
  expect(
    (await runMultiAgentWorkflow(f.options, { config: f.config, pause: f.pause })).status,
  ).toBe('paused');
  f.options.revalidateEvidence = async () => false;
  expect(
    (
      await runMultiAgentWorkflow(f.options, {
        config: f.config,
        pause: createMultiAgentPauseController(),
      })
    ).status,
  ).toBe('stale_evidence');
  expect(f.search).toHaveBeenCalledTimes(1);
  expect(f.requests).toHaveLength(1);
});

test('post-tool drain holds the exact private pair until a separate resumed invocation', async () => {
  const f = fixture('post-tool');
  const input = f.options.operationJournal.loadOrCreate;
  let entered!: () => void;
  let release!: () => void;
  const sealing = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  f.options.operationJournal.loadOrCreate = async (identity) => {
    if (identity.operationId === 'model-2:context') {
      entered();
      await held;
    }
    return input(identity);
  };
  const first = runMultiAgentWorkflow(f.options, { config: f.config, pause: f.pause });
  try {
    await expect(
      Promise.race([sealing.then(() => 'held'), first.then(() => 'settled')]),
    ).resolves.toBe('held');
  } finally {
    release();
  }
  expect(await first).toMatchObject({
    status: 'paused',
    pauseReason: 'background-paused',
    checkpoint: { awaitingAuthorization: 'model-2' },
  });
  expect(f.consent.authorize).toHaveBeenCalledTimes(1);
  expect(f.requests).toHaveLength(1);
  const second = await runMultiAgentWorkflow(f.options, { config: f.config });
  expect(second.status).toBe('result');
  expect(f.requests).toHaveLength(2);
  expect(f.search).toHaveBeenCalledTimes(1);
  expect(f.requests[1]!.messages).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        role: 'assistant',
        toolCalls: [expect.objectContaining({ id: 'synthetic-call' })],
      }),
      expect.objectContaining({ role: 'tool', toolCallId: 'synthetic-call' }),
    ]),
  );
});

test.each(['stop', 'wrong-owner', 'deleted-context', 'consent-expired'] as const)(
  '%s cannot dispatch a new model or repeat the completed post-tool search',
  async (fault) => {
    const f = fixture('post-tool');
    const first = await runMultiAgentWorkflow(f.options, { config: f.config, pause: f.pause });
    expect(first).toMatchObject({
      status: 'paused',
      checkpoint: { awaitingAuthorization: 'model-2' },
    });
    const controller = new AbortController();
    if (fault === 'stop') controller.abort();
    if (fault === 'deleted-context') f.records.delete('model-2:context');
    if (fault === 'consent-expired') f.consent.authorize.mockResolvedValue('renewal_required');
    const options =
      fault === 'wrong-owner'
        ? { ...f.options, execution: { ...f.options.execution, operationRunId: 'different-owner' } }
        : f.options;
    const result = await runMultiAgentWorkflow(options, {
      config: f.config,
      signal: controller.signal,
    });
    expect(result.status).not.toBe('result');
    expect(f.requests).toHaveLength(1);
    expect(f.search).toHaveBeenCalledTimes(1);
  },
);

test('prepared external search settles live-only without replaying the authorized dispatch', async () => {
  const f = fixture();
  const journal = f.options.operationJournal;
  let durable = true;
  journal.refreshRecovery = async () => durable;
  journal.settle = async (identity) => {
    if (identity.operationId.endsWith(':search')) {
      durable = false;
      return 'live-only';
    }
    return durable && (await journal.complete(identity)) ? 'durable' : 'live-only';
  };
  const result = await runMultiAgentWorkflow(f.options, { config: f.config, pause: f.pause });
  expect(result.status).toBe('result');
  expect(f.search).toHaveBeenCalledTimes(1);
  expect(f.externalConsent.authorize).toHaveBeenCalledTimes(1);
  expect(f.records.get('tool-1:search')?.state).toEqual({ status: 'pending' });
  expect(f.requests).toHaveLength(2);
  expect(
    (
      await runMultiAgentWorkflow(f.options, {
        config: f.config,
        pause: createMultiAgentPauseController(),
      })
    ).status,
  ).toBe('stale_evidence');
  expect(f.search).toHaveBeenCalledTimes(1);
});
test.each([false, true])(
  'size final restores only an actually admitted completed read (%s corrupted)',
  async (corrupt) => {
    const f = fixture('model');
    const options = { ...f.options, conversationReply: true as const, conversationWindowTokens: 1 };
    const first = await runMultiAgentWorkflow(options, { config: f.config, pause: f.pause });
    expect(first).toMatchObject({
      status: 'paused',
      checkpoint: { awaitingAuthorization: 'model-2' },
    });
    expect(f.requests).toHaveLength(1);
    expect(f.search).toHaveBeenCalledTimes(1);
    const privateRow = f.records.get('model-2:context')!;
    const privateState = JSON.parse(privateRow.input);
    expect(privateState.completedConversationRead).toEqual(expect.any(String));
    const ready = f.records.get('model-2:call-1')!;
    expect(JSON.parse(ready.input).request.tools).toBeUndefined();
    if (corrupt)
      privateRow.input = JSON.stringify({ ...privateState, completedConversationRead: '[]' });
    const resumed = await runMultiAgentWorkflow(options, {
      config: f.config,
      pause: createMultiAgentPauseController(),
    });
    expect(f.search).toHaveBeenCalledTimes(1);
    if (corrupt) {
      expect(resumed.status).not.toBe('result');
      expect(f.requests).toHaveLength(1);
    } else {
      expect(resumed.status).toBe('result');
      expect(f.requests).toHaveLength(2);
      expect(f.requests[1]!.tools).toBeUndefined();
      expect(f.requests[1]!.messages.filter((message) => message.role === 'tool')).toEqual([
        expect.objectContaining({ toolCallId: 'synthetic-call' }),
      ]);
    }
  },
);
