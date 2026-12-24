import type { NativeRealtimeVoice } from '../nativeRealtimeVoice';
import { createRealtimeVoiceSession } from '../realtimeVoiceSession';
import type { VoicePhase } from '../voiceTurn';

/** Native call controls that only record how they were used. */
export const realtimeVoiceControls = () => ({
  open: jest.fn(async () => {}),
  stop: jest.fn(async () => {}),
  pause: jest.fn(async () => {}),
  resume: jest.fn(async () => {}),
  interrupt: jest.fn(async () => {}),
});

/** A real session over a synthetic native call; no audio hardware. */
export function realtimeVoiceSessionFixture() {
  let stateEvent: (id: string, phase: VoicePhase) => void = () => {};
  let interrupted: (id: string) => void = () => {};
  let systemCall = (_id: string, _active: boolean) => {};
  const native: NativeRealtimeVoice = {
    ...realtimeVoiceControls(),
    onState: listener => {
      stateEvent = listener;
      return jest.fn();
    },
    onTranscript: jest.fn(() => jest.fn()),
    onSystemCall: listener => {
      systemCall = listener;
      return jest.fn();
    },
    onInterrupted: listener => {
      interrupted = listener;
      return jest.fn();
    },
  };
  const credentials = jest.fn(async () => ({
    model: 'gpt-realtime-2.1',
    apiKey: 'synthetic-test-key',
  }));
  let current = true;
  const changed = jest.fn();
  const session = createRealtimeVoiceSession({
    native,
    model: 'gpt-realtime-2.1',
    sessionId: 7,
    credentials,
    isCurrent: () => current,
    changed,
    transcript: jest.fn(),
  });
  return {
    session,
    systemCall: (id: string, active: boolean) => systemCall(id, active),
    native,
    credentials,
    changed,
    state: (id: string, phase: VoicePhase) => stateEvent(id, phase),
    interrupt: (id: string) => interrupted(id),
    invalidate: () => {
      current = false;
    },
  };
}
