import { createRealtimeVoiceSession } from '../realtimeVoiceSession';
import type { VoicePhase } from '../voiceTurn';

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

/** A Live call in the listening phase, over a fake native module. */
async function liveCall() {
  const on: Record<string, (id: string, value?: never) => void> = {};
  const listen = (name: string) => (listener: never) => {
    on[name] = listener;
    return () => {};
  };
  let id = '';
  let current = true;
  const native = {
    open: jest.fn(async (opened: string) => {
      id = opened;
    }),
    stop: jest.fn(async () => {}),
    pause: jest.fn(async () => {}),
    resume: jest.fn<Promise<void>, [string]>(async () => {}),
    interrupt: jest.fn(async () => {}),
    onState: listen('state'),
    onTranscript: listen('transcript'),
    onSystemCall: listen('systemCall'),
    onPaused: listen('paused'),
    onResumed: listen('resumed'),
    onInterrupted: listen('interrupted'),
  };
  const session = createRealtimeVoiceSession({
    native,
    model: 'gpt-live-1.1',
    liveAudioOnly: true,
    sessionId: 1,
    credentials: async () => ({
      model: 'gpt-live-1.1',
      apiKey: 'synthetic',
      preferences: { schema: 1, language: 'auto', voice: 'default' },
    }),
    isCurrent: () => current,
    changed: jest.fn(),
    transcript: jest.fn(),
  });
  session.start();
  await flush();
  const emit = (name: string, value?: VoicePhase | boolean, call = id) =>
    on[name]!(call, value as never);
  emit('systemCall', true);
  emit('state', 'listening');
  return { session, native, emit, invalidate: () => (current = false) };
}

test('only a release of this muted call opens it again', async () => {
  const { session, native, emit } = await liveCall();
  emit('state', 'speaking');
  emit('resumed');
  // Not muted, so there is nothing to lift.
  expect(session.getState().phase).toBe('speaking');
  session.mute();
  await flush();
  emit('resumed', undefined, 'another-call');
  expect(session.getState().phase).toBe('stopped');
  emit('resumed');
  expect(session.getState().phase).toBe('listening');
  expect(session.isSystemCallActive()).toBe(true);
  expect(native.resume).not.toHaveBeenCalled();
  session.mute();
  await flush();
  expect(native.pause).toHaveBeenCalledTimes(2);
});

test('a release ends a call whose consent or selection is gone', async () => {
  const { session, native, emit, invalidate } = await liveCall();
  session.mute();
  await flush();
  invalidate();
  emit('resumed');
  await flush();
  expect(session.getState()).toMatchObject({ error: 'consent' });
  expect(native.stop).toHaveBeenCalledTimes(1);
});

test('a release that arrives after the call ended revives nothing', async () => {
  const { session, native, emit } = await liveCall();
  session.mute();
  await flush();
  session.stop();
  emit('resumed');
  await flush();
  emit('resumed');
  expect(session.getState().phase).toBe('stopped');
  expect(native.stop).toHaveBeenCalledTimes(1);
});

test('a mute on the system call screen cancels a release begun in the app', async () => {
  const { session, native, emit } = await liveCall();
  session.mute();
  await flush();
  let refuse!: () => void;
  native.resume.mockImplementationOnce(
    () => new Promise((_, reject) => (refuse = () => reject(new Error()))),
  );
  session.resume();
  // Native reports the mute first and then rejects the release.
  emit('paused');
  refuse();
  await flush();
  expect(session.getState().phase).toBe('stopped');
  expect(native.stop).not.toHaveBeenCalled();
  session.resume();
  await flush();
  expect(native.resume).toHaveBeenCalledTimes(2);
});
