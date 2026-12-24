import { run } from './lookupAnswerFixture';

const routes = [
  ['on-device', false],
  ['remote', true],
] as const;

test.each(routes)(
  'a stalled %s report is asked once more with its evidence',
  async (_n, remote) => {
    const { result, watched, search } = run({ report: true, remote });
    expect(await result).toMatchObject({
      status: 'result',
      checkpoint: { modelCalls: 3, toolCalls: 1 },
    });
    expect(search).toHaveBeenCalledTimes(1);
    expect(watched).toHaveLength(2);
    // The same checked evidence, without the finished handoff or another offer.
    expect(watched[1]?.messages).toEqual(
      watched[0]?.messages.slice(0, watched[1]?.messages.length),
    );
    expect(watched[1]?.messages.some((m) => m.role === 'tool')).toBe(false);
    expect(watched[1]?.tools).toBeUndefined();
  },
);

test.each(routes)('a second stall of a %s report ends the run', async (_n, remote) => {
  const { result, watched } = run({
    report: true,
    remote,
    limit: 6,
    codes: ['response_stalled', 'response_stalled', 'response_stalled'],
  });
  expect(await result).toMatchObject({
    status: 'unavailable',
    providerErrorCode: 'response_stalled',
    checkpoint: { modelCalls: 3 },
  });
  expect(watched).toHaveLength(2);
});

test('the retry stays inside the original budget', async () => {
  const { result, watched } = run({ report: true, limit: 2 });
  expect(await result).toMatchObject({ providerErrorCode: 'response_stalled' });
  expect(watched).toHaveLength(1);
});

test('the retry cannot start another read', async () => {
  const { result, watched, search } = run({ report: true, illegalCall: true });
  expect(await result).toMatchObject({ providerErrorCode: 'response_stalled' });
  expect(watched).toHaveLength(2);
  expect(search).toHaveBeenCalledTimes(1);
});

test('changed records and Stop prevent the retry', async () => {
  const changed = run({ report: true, stale: true });
  expect(await changed.result).toMatchObject({ status: 'stale_evidence' });
  expect(changed.watched).toHaveLength(1);
  const stopped = run({ report: true, stopAt: 1 });
  expect(await stopped.result).toMatchObject({ status: 'cancelled' });
  expect(stopped.watched).toHaveLength(1);
});

test('another provider failure is not retried', async () => {
  const { result, watched } = run({ report: true, codes: ['context_limit'] });
  expect(await result).toMatchObject({ providerErrorCode: 'context_limit' });
  expect(watched).toHaveLength(1);
});

test('the screen is cleared before the next reply, which is then shown', async () => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
  try {
    const { result, timeline, answers, signals } = run({
      report: true,
      silent: true,
      preview: true,
      partial: 'draft',
    });
    await jest.advanceTimersByTimeAsync(29_999);
    const beforeStop = timeline.length;
    await jest.advanceTimersByTimeAsync(1);
    expect(await result).toMatchObject({ status: 'result' });
    expect(signals[0]?.aborted).toBe(true);
    expect(timeline.slice(beforeStop, beforeStop + 2)).toEqual([
      'started:',
      'progress:revised_response',
    ]);
    const shown = timeline.slice(timeline.lastIndexOf('started:') + 1);
    expect(shown.some((entry) => entry.includes('draft'))).toBe(false);
    expect(shown.some((entry) => entry.includes(answers[0]!))).toBe(true);
  } finally {
    jest.useRealTimers();
  }
});
