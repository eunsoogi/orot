import { run } from './lookupAnswerFixture';

describe('declared limits on a virtual clock', () => {
  beforeEach(() => jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] }));
  afterEach(() => jest.useRealTimers());

  test.each([false, true])(
    'a silent reply is cancelled at 120 s and retried once (remote %s)',
    async (remote) => {
      const { result, watched, signals, search } = run({ silent: true, remote });
      await jest.advanceTimersByTimeAsync(119_999);
      expect(watched).toHaveLength(1);
      expect(signals[0]?.aborted).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      expect(signals[0]?.aborted).toBe(true);
      expect(await result).toMatchObject({ status: 'result', checkpoint: { modelCalls: 3 } });
      expect(watched).toHaveLength(2);
      expect(search).toHaveBeenCalledTimes(1);
    },
  );

  test('a second silent reply keeps the stalled failure for Retry', async () => {
    const { result, watched, signals } = run({
      silent: true,
      codes: ['response_stalled', 'response_stalled'],
    });
    await jest.advanceTimersByTimeAsync(240_000);
    expect(await result).toMatchObject({
      status: 'unavailable',
      providerErrorCode: 'response_stalled',
    });
    expect(watched).toHaveLength(2);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });

  test('Stop during the wait ends the turn without a retry', async () => {
    const { result, watched, control, signals } = run({ silent: true });
    await jest.advanceTimersByTimeAsync(60_000);
    control.abort();
    expect(await result).toMatchObject({ status: 'cancelled' });
    expect(signals[0]?.aborted).toBe(true);
    await jest.advanceTimersByTimeAsync(240_000);
    expect(watched).toHaveLength(1);
  });

  test.each([
    ['consent is withdrawn', { consentAt: 3 }],
    ['another recipient is selected', { recipientChangeAt: 3 }],
  ])('nothing is sent when %s before the retry', async (_name, change) => {
    const { result, watched } = run({ silent: true, remote: true, ...change });
    await jest.advanceTimersByTimeAsync(120_000);
    expect(await result).not.toMatchObject({ status: 'result' });
    expect(watched).toHaveLength(1);
  });
});
