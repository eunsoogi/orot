import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { bindChatGPTPlanPageDispatch } from '../chatGPTPlanPageDispatch';

function fixture(
  timeRange?: OutboundProcessingRequest['allowedScope']['timeRange'],
) {
  const controller = new AbortController();
  let valid = true;
  let resolve: (value: { text: string }) => void = () => {};
  const terminal = new Promise<{ text: string }>(done => {
    resolve = done;
  });
  const stop = jest.fn();
  const submit = jest.fn(() => ({ stop, terminal }));
  const prepare = jest.fn(async () => ({
    cancel: stop,
    admitAndSubmit: submit,
  }));
  const authorize = jest.fn(async () => 'authorized' as const);
  const r: OutboundProcessingRequest = {
    operationRunId: 'generated:page:8',
    providerId: 'synthetic-plan',
    modelId: 'selected',
    recipient: 'generated-recipient',
    remoteProcessing: true,
    allowedScope: {
      sourceKinds: ['personal_record'],
      sourceIds: ['recording'],
      ...(timeRange ? { timeRange } : {}),
    },
    consentScope: {
      purpose: 'encounter_transcript_review',
      dataCategories: ['selected_recording_transcript'],
      policyVersion: 'single-recording-v1',
    },
    payload: {
      messages: [
        { role: 'system', content: 'instruction' },
        { role: 'user', content: 'last generated segment' },
        { role: 'user', content: 'citations' },
        { role: 'user', content: 'schema' },
      ],
    },
    signal: controller.signal,
  };
  const page = bindChatGPTPlanPageDispatch({
    consent: {
      authorize,
      isAuthorizationCurrent: request => request === r && valid,
      subscribeAuthorizationInvalidation: () => () => {},
    },
    account: 'selected-account',
    model: r.modelId,
    recipient: r.recipient,
    providerId: r.providerId,
    operation: r.operationRunId,
    isCurrent: () => valid,
    native: { prepare },
    transcript: {
      sourceId: 'recording',
      segments: [
        {
          id: 'last-segment',
          transcriptId: 'last-transcript',
          revision: 3,
          text: 'generated',
          effectiveAt: '2026-01-01T00:00:00Z',
          audioRange: { startMs: 0, endMs: 1000 },
        },
      ],
    },
  });
  return {
    page,
    r,
    submit,
    prepare,
    stop,
    authorize,
    resolve,
    controller,
    revoke: () => {
      valid = false;
    },
  };
}

test('consumes a single exact Plan grant and accepts only its current terminal', async () => {
  const f = fixture();
  expect((await f.page.generate(f.r.payload, { signal: f.r.signal })).ok).toBe(
    false,
  );
  expect(await f.page.consent.authorize(f.r)).toBe('authorized');
  expect(f.page.consent.isAuthorizationCurrent?.({ ...f.r })).toBe(false);
  const substituted = {
    ...f.r.payload,
    messages: f.r.payload.messages.map(message => ({
      ...message,
      content: 'substitution',
    })),
  };
  expect((await f.page.generate(substituted, { signal: f.r.signal })).ok).toBe(
    false,
  );
  const result = f.page.generate(f.r.payload, { signal: f.r.signal });
  await Promise.resolve();
  expect(f.submit).toHaveBeenCalledTimes(1);
  expect(f.prepare).toHaveBeenCalledWith(
    expect.objectContaining({
      account: 'selected-account',
      model: 'selected',
      source: 'recording',
      revisions: [{ id: 'last-segment', revision: 3 }],
      wire: expect.objectContaining({ transcript: 'last generated segment' }),
    }),
    expect.anything(),
  );
  expect((await f.page.generate(f.r.payload, { signal: f.r.signal })).ok).toBe(
    false,
  );
  expect(f.authorize).toHaveBeenCalledTimes(1);
  f.resolve({ text: 'generated final' });
  expect(await result).toMatchObject({
    ok: true,
    value: { text: 'generated final' },
  });
});

test.each(['stop', 'retired'] as const)(
  'denies a late terminal after %s',
  async mode => {
    const f = fixture();
    expect(await f.page.consent.authorize(f.r)).toBe('authorized');
    const result = f.page.generate(f.r.payload, { signal: f.r.signal });
    await Promise.resolve();
    if (mode === 'stop') f.controller.abort();
    else f.revoke();
    f.resolve({ text: 'must not appear' });
    expect((await result).ok).toBe(false);
    expect(f.submit).toHaveBeenCalledTimes(1);
    if (mode === 'stop') expect(f.stop).toHaveBeenCalledTimes(1);
  },
);

test('a page revoked while native prepares is cancelled before synchronous submission', async () => {
  const f = fixture();
  let release: () => void = () => {};
  const wait = new Promise<void>(resolve => {
    release = resolve;
  });
  f.prepare.mockImplementationOnce(async () => {
    await wait;
    return { cancel: f.stop, admitAndSubmit: f.submit };
  });
  expect(await f.page.consent.authorize(f.r)).toBe('authorized');
  const result = f.page.generate(f.r.payload, { signal: f.r.signal });
  expect(f.prepare).toHaveBeenCalledTimes(1);
  f.revoke();
  release();
  expect((await result).ok).toBe(false);
  expect(f.stop).toHaveBeenCalledTimes(1);
  expect(f.submit).not.toHaveBeenCalled();
});

test('refuses a time-scoped grant on a positional whole-page request', async () => {
  const f = fixture({
    fromInclusive: '2026-01-01T01:00:00Z',
    toExclusive: '2026-01-01T02:00:00Z',
  });
  expect(await f.page.consent.authorize(f.r)).toBe('renewal_required');
  expect(f.authorize).not.toHaveBeenCalled();
  expect((await f.page.generate(f.r.payload, { signal: f.r.signal })).ok).toBe(
    false,
  );
  expect(f.prepare).not.toHaveBeenCalled();
});

test('a throwing native arm retires the prepared ticket and spends the page', async () => {
  const f = fixture();
  f.submit.mockImplementationOnce(() => {
    throw new Error('Synthetic native arm failure.');
  });
  expect(await f.page.consent.authorize(f.r)).toBe('authorized');
  expect((await f.page.generate(f.r.payload, { signal: f.r.signal })).ok).toBe(
    false,
  );
  expect((await f.page.generate(f.r.payload, { signal: f.r.signal })).ok).toBe(
    false,
  );
  expect(f.prepare).toHaveBeenCalledTimes(1);
  expect(f.submit).toHaveBeenCalledTimes(1);
  expect(f.stop).toHaveBeenCalledTimes(1);
});

test('sends a cut page once more with its own approval and never a third time', async () => {
  const f = fixture();
  const cut = {
    cancel: f.stop,
    admitAndSubmit: () => ({
      stop: f.stop,
      terminal: Promise.resolve({ text: '', cut: true }),
    }),
  };
  f.prepare.mockResolvedValue(cut as never);
  const send = (repeated?: true) =>
    f.page.generate(f.r.payload, {
      signal: f.r.signal,
      ...(repeated && { repeated }),
    });
  const limit = { ok: false, error: { code: 'output_length_limit' } };
  expect(await f.page.consent.authorize(f.r)).toBe('authorized');
  expect(await send()).toMatchObject(limit);
  // Without a new approval, and without the mark of the runtime, nothing is sent.
  expect(await send(true)).not.toMatchObject(limit);
  expect(await f.page.consent.authorize(f.r)).toBe('authorized');
  expect(await send()).not.toMatchObject(limit);
  expect(f.prepare).toHaveBeenCalledTimes(1);
  expect(await send(true)).toMatchObject(limit);
  expect(f.prepare).toHaveBeenCalledTimes(2);
  expect(f.prepare.mock.calls[1]).toEqual(f.prepare.mock.calls[0]);
  expect(await f.page.consent.authorize(f.r)).toBe('renewal_required');
  expect(await send(true)).not.toMatchObject(limit);
  expect(f.prepare).toHaveBeenCalledTimes(2);
  // Leaving the page releases what native keeps for it.
  f.page.dispose();
  expect(f.stop).toHaveBeenCalledTimes(1);
});

test('refuses a second request with other content after a cut page', async () => {
  const f = fixture();
  f.prepare.mockResolvedValue({
    cancel: f.stop,
    admitAndSubmit: () => ({
      stop: f.stop,
      terminal: Promise.resolve({ text: '', cut: true }),
    }),
  } as never);
  expect(await f.page.consent.authorize(f.r)).toBe('authorized');
  await f.page.generate(f.r.payload, { signal: f.r.signal });
  const [instruction, , ...rest] = f.r.payload.messages;
  const other = { role: 'user' as const, content: 'other' };
  const payload = { messages: [instruction!, other, ...rest] };
  expect(await f.page.consent.authorize({ ...f.r, payload })).toBe(
    'renewal_required',
  );
  expect(f.authorize).toHaveBeenCalledTimes(1);
  expect(f.prepare).toHaveBeenCalledTimes(1);
});
