import { createDuplexVoiceSession } from '../duplexVoiceSession';
import type {
  NativeDuplexVoice,
  DuplexTranscript,
  DuplexSpeechStart,
} from '../nativeDuplexVoice';
import type { VoiceConversationDependencies } from '../createVoicePorts';

export const flush = async () => {
  for (let i = 0; i < 15; i++) await Promise.resolve();
};
// All test operations share a synthetic native call and no audio hardware.
export const identity = { sessionId: 1, providerId: 'local', turnId: 'start' };
export function setup() {
  let transcript = (_: DuplexTranscript) => {};
  let started = (_: DuplexSpeechStart) => {};
  let interrupted = (_: string) => {};
  let systemCall = (_id: string, _active: boolean) => {};
  const native: NativeDuplexVoice = {
    open: jest.fn(async () => {}),
    stop: jest.fn(async () => {}),
    interruptOutput: jest.fn(async () => {}),
    speak: jest.fn(async () => true),
    finishCapture: jest.fn(),
    onTranscript: listener => {
      transcript = listener;
      return jest.fn();
    },
    onSpeechStarted: listener => {
      started = listener;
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
  const deps = {
    native: { duplex: native },
    authorize: jest.fn(async () => true),
    isCurrent: jest.fn(() => true),
    photoPending: jest.fn(() => false),
    submit: jest.fn(async () => 'answer'),
    cancel: jest.fn(async () => {}),
    language: 'ko-KR',
  } as unknown as VoiceConversationDependencies;
  const session = createDuplexVoiceSession(deps, native, jest.fn());
  const callId = 'start-call-1';
  return {
    session,
    systemCall: (id: string, active: boolean) => systemCall(id, active),
    native,
    deps,
    callId,
    start: (generation: number) => started({ callId, generation }),
    say: (generation: number, text = 'hello') =>
      transcript({ callId, generation, text }),
    raw: (event: DuplexTranscript) => transcript(event),
    interrupted: () => interrupted(callId),
  };
}
