import { DeviceEventEmitter } from 'react-native';
import type { LiveCommonRegistration } from '../nativeLiveCommonConversation';

/** Synthetic native events of one call: no socket, microphone or provider. */
export function emitFakeLiveCommonBatch(
  callId: string,
  registration: LiveCommonRegistration,
  challengeId: string,
  sessionId = 'native-session',
  callSocketEpoch = 'native-socket',
  tool = {
    name: 'local-health-context',
    args: '{"topics":["measurements"],"days":7}',
  },
  question = challengeId,
) {
  const owner = {
    callId,
    sessionId,
    socketEpoch: 'native-socket',
    delegationId: 'delegation-' + question,
    responseId: 'response-' + challengeId,
  };
  DeviceEventEmitter.emit('VoiceRealtimeCommonToolBatch', {
    owner,
    manifestRevision: registration.manifestRevision,
    calls: [
      {
        ...owner,
        socketEpoch: callSocketEpoch,
        ...tool,
        challengeId,
        toolCallId: 'tool-' + challengeId,
      },
    ],
  });
}

export function emitFakeLiveReadyBatch(
  callId: string,
  registration: LiveCommonRegistration,
  challenge: string,
  tool?: Parameters<typeof emitFakeLiveCommonBatch>[5],
) {
  DeviceEventEmitter.emit('VoiceRealtimeState', { callId, phase: 'listening' });
  DeviceEventEmitter.emit('VoiceRealtimeCommonToolsReady', {
    callId,
    sessionId: 'native-session',
    socketEpoch: 'native-socket',
    registration,
  });
  emitFakeLiveCommonBatch(
    callId,
    registration,
    challenge,
    undefined,
    undefined,
    tool,
  );
}

/** The assistant's first audio of an answer; native reports it in every app state. */
export function emitFakeLiveSpeech(callId: string) {
  DeviceEventEmitter.emit('VoiceRealtimeState', { callId, phase: 'speaking' });
}

/** One live caption line. Native sends these only while the app is in front. The
 * lines of the time away follow on the return, or when the call ends, and are marked. */
export function emitFakeLiveCaption(
  callId: string,
  role: 'user' | 'assistant',
  text: string,
  late?: { readonly itemId: string },
) {
  DeviceEventEmitter.emit('VoiceRealtimeTranscript', {
    callId,
    itemId: role + '-line',
    role,
    text,
    ...(late ? { ...late, whileAway: true } : {}),
  });
}

/** Delivers native's activation witness for one specific synthetic call. */
export function emitFakeLiveSystemCall(callId: string, active: boolean) {
  DeviceEventEmitter.emit('VoiceRealtimeSystemCall', { callId, active });
}
