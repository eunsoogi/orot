import type {
  NativeRealtimeVoice,
  RealtimeTranscript,
} from '../nativeRealtimeVoice';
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
export function realtimeVoiceSessionFixture(liveAudioOnly = false) {
  let stateEvent: (id: string, phase: VoicePhase) => void = () => {};
  let interrupted: (id: string) => void = () => {};
  let words: (event: RealtimeTranscript) => void = () => {};
  let systemCall = (_id: string, _active: boolean) => {};
  const native: NativeRealtimeVoice = {
    ...realtimeVoiceControls(),
    onState: listener => {
      stateEvent = listener;
      return jest.fn();
    },
    onTranscript: listener => {
      words = listener;
      return jest.fn();
    },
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
    ...(liveAudioOnly
      ? {
          preferences: {
            schema: 1,
            language: 'auto',
            voice: 'default',
          } as const,
        }
      : {}),
  }));
  let current = true;
  let consentMissing = false;
  const changed = jest.fn();
  const transcript = jest.fn();
  const session = createRealtimeVoiceSession({
    native,
    model: 'gpt-realtime-2.1',
    sessionId: 7,
    liveAudioOnly,
    credentials,
    isCurrent: () => current,
    consentMissing: () => consentMissing,
    changed,
    transcript,
  });
  return {
    session,
    systemCall: (id: string, active: boolean) => systemCall(id, active),
    native,
    credentials,
    changed,
    transcript,
    words: (event: RealtimeTranscript) => words(event),
    state: (id: string, phase: VoicePhase) => stateEvent(id, phase),
    interrupt: (id: string) => interrupted(id),
    invalidate: (withoutConsent = false) => {
      current = false;
      consentMissing = withoutConsent;
    },
  };
}
