import { realtimeVoiceSessionFixture } from '../testSupport/realtimeVoiceSessionFixture';

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
it('opens only after explicit start and never invokes a text provider', async () => {
  const f = realtimeVoiceSessionFixture();
  expect(f.native.open).not.toHaveBeenCalled();
  f.session.start();
  await flush();
  expect(f.native.open).toHaveBeenCalledWith(
    expect.any(String),
    'gpt-realtime-2.1',
    'synthetic-test-key',
    'ko-KR',
  );
  const id = (f.native.open as jest.Mock).mock.calls[0][0];
  f.state(id, 'speaking');
  expect(f.session.getState().phase).toBe('speaking');
  f.session.interrupt();
  expect(f.native.interrupt).toHaveBeenCalledWith(id);
  f.session.stop();
  await flush();
  expect(f.session.getState().phase).toBe('stopped');
  f.state(id, 'speaking');
  expect(f.session.getState().phase).toBe('stopped');
});
it('does not open a changed model or silently fall back', async () => {
  const f = realtimeVoiceSessionFixture();
  f.credentials.mockResolvedValue({ model: 'other', apiKey: 'synthetic' });
  f.session.start();
  await flush();
  expect(f.native.open).not.toHaveBeenCalled();
  expect(f.session.getState().error).toBe('provider');
});
it.each([
  ['provider', 'the route', false],
  ['consent', 'the consent', true],
])(
  'ends with %s when %s is gone while credentials load',
  async (error, _, withoutConsent) => {
    const f = realtimeVoiceSessionFixture();
    let resolve!: (value: { model: string; apiKey: string }) => void;
    f.credentials.mockImplementation(
      () =>
        new Promise(done => {
          resolve = done;
        }),
    );
    f.session.start();
    f.invalidate(withoutConsent);
    resolve({ model: 'gpt-realtime-2.1', apiKey: 'synthetic' });
    await flush();
    expect(f.native.open).not.toHaveBeenCalled();
    expect(f.session.getState().phase).toBe('error');
    expect(f.session.getState().error).toBe(error);
  },
);
it.each([true, false])(
  'a call that opens after it lost its screen ends with its state: Live %s',
  async live => {
    const f = realtimeVoiceSessionFixture(live);
    let opened!: () => void;
    jest
      .mocked(f.native.open)
      .mockImplementation(() => new Promise<void>(done => (opened = done)));
    f.session.start();
    await flush();
    f.invalidate();
    opened();
    await flush();
    expect(f.session.getState()).toMatchObject({
      phase: 'error',
      error: 'provider',
    });
    expect(f.native.stop).toHaveBeenCalledTimes(1);
  },
);
it('closes a late open after end without resurrecting the call', async () => {
  const f = realtimeVoiceSessionFixture();
  let opened!: () => void;
  (f.native.open as jest.Mock).mockImplementation(
    () =>
      new Promise<void>(done => {
        opened = done;
      }),
  );
  f.session.start();
  await flush();
  f.session.stop();
  await flush();
  opened();
  await flush();
  expect(f.native.stop).toHaveBeenCalledTimes(2);
  expect(f.session.getState().phase).toBe('stopped');
});
it('retains failed cleanup ownership and retries rather than reopening', async () => {
  const f = realtimeVoiceSessionFixture();
  (f.native.stop as jest.Mock).mockRejectedValueOnce(
    new Error('synthetic release failure'),
  );
  f.session.start();
  await flush();
  f.session.stop();
  await flush();
  expect(f.session.getState().error).toBe('cleanup');
  f.session.resume();
  expect(f.native.open).toHaveBeenCalledTimes(1);
  f.session.stop();
  await flush();
  expect(f.session.getState().phase).toBe('stopped');
});
it('retries a failed release behind the error that is shown', async () => {
  const f = realtimeVoiceSessionFixture();
  const failure = new Error('synthetic release failure');
  jest
    .mocked(f.native.stop)
    .mockRejectedValueOnce(failure)
    .mockRejectedValueOnce(failure);
  f.session.start();
  await flush();
  f.session.fail();
  await flush();
  f.changed.mockClear();
  f.session.fail();
  await flush();
  // Nothing is published, so a render cannot start another retry by itself.
  expect(f.changed).not.toHaveBeenCalled();
  f.session.fail();
  await flush();
  expect(f.changed.mock.calls.map(([state]) => state.phase)).toEqual(['error']);
  expect(f.native.stop).toHaveBeenCalledTimes(3);
  f.session.start();
  await flush();
  expect(f.native.open).toHaveBeenCalledTimes(2);
});
it('disposal invalidates credential acquisition and subscriptions', async () => {
  const f = realtimeVoiceSessionFixture();
  f.session.start();
  f.session.dispose();
  await flush();
  expect(f.native.open).not.toHaveBeenCalled();
  f.session.resume();
  expect(f.native.open).not.toHaveBeenCalled();
});

it('mutes capture and resumes the same remote session without reopening or credentials', async () => {
  const f = realtimeVoiceSessionFixture();
  f.session.start();
  await flush();
  const id = (f.native.open as jest.Mock).mock.calls[0][0];
  f.state(id, 'listening');
  f.session.mute();
  await flush();
  expect(f.native.pause).toHaveBeenCalledWith(id);
  expect(f.session.getState().phase).toBe('stopped');
  f.state(id, 'speaking');
  expect(f.session.getState().phase).toBe('stopped');
  f.session.resume();
  await flush();
  expect(f.native.resume).toHaveBeenCalledWith(id);
  expect(f.native.open).toHaveBeenCalledTimes(1);
  expect(f.credentials).toHaveBeenCalledTimes(1);
  expect(f.native.stop).not.toHaveBeenCalled();
  f.state(id, 'listening');
  expect(f.session.getState().phase).toBe('listening');
  f.session.stop();
  await flush();
  expect(f.native.stop).toHaveBeenCalledWith(id);
});

test('only the current activated call permits continuation and stop revokes late grants', async () => {
  const f = realtimeVoiceSessionFixture();
  f.session.start();
  await flush();
  const id = (f.native.open as jest.Mock).mock.calls[0][0];
  expect(f.session.isSystemCallActive()).toBe(false);
  f.systemCall('foreign', true);
  expect(f.session.isSystemCallActive()).toBe(false);
  f.systemCall(id, true);
  expect(f.session.isSystemCallActive()).toBe(true);
  f.session.stop();
  expect(f.session.isSystemCallActive()).toBe(false);
  f.systemCall(id, true);
  await flush();
  f.systemCall(id, true);
  expect(f.session.isSystemCallActive()).toBe(false);
});

it('keeps the system call during a mute and gives it up when the call stops', async () => {
  const f = realtimeVoiceSessionFixture();
  f.session.start();
  await flush();
  const id = (f.native.open as jest.Mock).mock.calls[0][0];
  f.systemCall(id, true);
  f.state(id, 'listening');
  f.session.mute();
  await flush();
  expect(f.native.pause).toHaveBeenCalledWith(id);
  expect(f.session.isSystemCallActive()).toBe(true);
  f.session.stop();
  f.systemCall(id, true);
  await flush();
  expect(f.session.isSystemCallActive()).toBe(false);
});

test.each([true, false])(
  'words reach the screen only for a call that is still allowed: Live %s',
  async live => {
    const f = realtimeVoiceSessionFixture(live);
    f.session.start();
    await flush();
    const callId = (f.native.open as jest.Mock).mock.calls[0][0];
    f.state(callId, 'listening');
    const shown = (whileAway?: boolean) => {
      f.transcript.mockClear();
      f.words({
        callId,
        itemId: 'line',
        role: 'assistant',
        text: '합성 답',
        ...(whileAway ? { whileAway } : {}),
      });
      return f.transcript.mock.calls.length;
    };
    expect([shown(), shown(true)]).toEqual([1, 1]);
    f.session.mute();
    await flush();
    // Only a Live call is still heard while it is muted.
    expect([shown(), shown(true)]).toEqual(live ? [1, 1] : [0, 0]);
    f.session.resume();
    await flush();
    expect(shown()).toBe(1);
    f.invalidate();
    expect([shown(), shown(true)]).toEqual([0, 0]);
  },
);
