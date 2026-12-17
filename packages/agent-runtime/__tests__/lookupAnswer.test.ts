import { run } from './lookupAnswerFixture';

test('the fresh reply has the same evidence and no tools, callbacks or additional reads', async () => {
  const { result, watched, search, onProgress } = run();
  expect(await result).toMatchObject({
    status: 'result',
    checkpoint: { modelCalls: 3, toolCalls: 1 },
  });
  expect(search).toHaveBeenCalledTimes(1);
  expect(watched).toHaveLength(2);
  expect(watched[0]?.messages.at(-1)).toMatchObject({ role: 'tool', toolCallId: 'bounded-search' });
  expect(watched[1]?.messages).toEqual(watched[0]?.messages.slice(0, watched[1]?.messages.length));
  expect(watched[1]?.messages.some((m) => m.role === 'tool')).toBe(false);
  expect(watched[1]?.tools).toBeUndefined();
  expect(watched[1]?.toolChoice).toBeUndefined();
  expect(onProgress).toHaveBeenCalledWith({ type: 'model_started', phase: 'revised_response' });
});

test.each([2, 3, 6])(
  'the retry is bounded by the original budget of %i and never repeated',
  async (limit) => {
    const { result, watched, search } = run({
      limit,
      codes: ['response_stalled', 'response_stalled'],
    });
    expect(await result).toMatchObject({
      status: 'unavailable',
      providerErrorCode: 'response_stalled',
      checkpoint: { modelCalls: Math.min(3, limit) },
    });
    expect(watched).toHaveLength(Math.min(2, limit - 1));
    expect(search).toHaveBeenCalledTimes(1);
  },
);

test('a late request for another lookup cannot dispatch', async () => {
  const { result, watched, search } = run({ illegalCall: true });
  expect(await result).toMatchObject({
    status: 'unavailable',
    providerErrorCode: 'response_stalled',
  });
  expect(watched).toHaveLength(2);
  expect(search).toHaveBeenCalledTimes(1);
});

test.each([1, 2])('Stop during attempt %i prevents any successor', async (stopAt) => {
  const { result, watched, search } = run({ stopAt });
  expect(await result).toMatchObject({ status: 'cancelled' });
  expect(watched).toHaveLength(stopAt);
  expect(search).toHaveBeenCalledTimes(1);
});

test('a changed source cannot authorize a retry', async () => {
  const { result, watched } = run({ stale: true });
  expect(await result).toMatchObject({ status: 'stale_evidence' });
  expect(watched).toHaveLength(1);
});

test.each([
  'context_limit',
  'safety_refusal',
  'rate_limited',
  'provider_unavailable',
  'internal_error',
] as const)('a real %s failure is preserved', async (code) => {
  const { result, watched } = run({ codes: [code] });
  expect(await result).toMatchObject({ status: 'unavailable', providerErrorCode: code });
  expect(watched).toHaveLength(1);
});

test.each([{ canWatch: false }, { watch: false }])('unaffected route %p', async (settings) => {
  const { result, watched, search } = run(settings);
  expect(await result).toMatchObject({ status: 'result', checkpoint: { modelCalls: 2 } });
  expect(watched).toHaveLength(0);
  expect(search).toHaveBeenCalledTimes(1);
});

test('a remote route retries the same way', async () => {
  const { result, watched, search } = run({ remote: true });
  expect(await result).toMatchObject({
    status: 'result',
    checkpoint: { modelCalls: 3, toolCalls: 1 },
  });
  expect(watched).toHaveLength(2);
  expect(watched[1]?.tools).toBeUndefined();
  expect(search).toHaveBeenCalledTimes(1);
});
