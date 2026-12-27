import { act, waitFor } from '@testing-library/react-native';
import { DeviceEventEmitter, NativeModules, Platform } from 'react-native';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import {
  canonicalLiveCommonRegistration,
  createLiveCommonHealthPort,
} from '../createLiveCommonHealthPort';
import { liveCommonConversationRun } from '../liveCommonConversationRun';
import { nativeLiveCommonConversation } from '../nativeLiveCommonConversation';
import { fakeLiveCommonNative, witness } from './fakeLiveCommonNative';

type Args = Record<string, unknown>;

/** One synthetic call that reads saved data: the native events, port and graph
 * are the shipped ones; only the native module, its transport and the consent
 * store are fake. Close it before the test ends. */
export async function openLiveReadCall(input: {
  readonly callId: string;
  readonly openData: () => Promise<AiFeatureLocalData>;
}) {
  const registration = canonicalLiveCommonRegistration({
    ...witness,
    policy: 'common-tools-v4',
  });
  const bridge = fakeLiveCommonNative();
  let challenge = '';
  bridge.isLiveCommonConversationToolCurrent.mockImplementation(
    (_call, _session, _delegation, _response, id) => id === challenge,
  );
  const priorNative = NativeModules.VoiceRealtimeModule;
  const priorPlatform = Object.getOwnPropertyDescriptor(Platform, 'OS')!;
  NativeModules.VoiceRealtimeModule = bridge;
  Object.defineProperty(Platform, 'OS', { configurable: true, value: 'ios' });
  const conversation = liveCommonConversationRun(
    () =>
      createLiveCommonHealthPort({
        native: nativeLiveCommonConversation()!,
        registration,
        settings: {
          kind: 'active',
          commonToolsPolicy: 'common-tools-v4',
          current: () => true,
        } as Parameters<typeof createLiveCommonHealthPort>[0]['settings'],
        current: () => true,
        toolOwnerCurrent: () => true,
        protectedDataAvailable: async () => true,
        openData: input.openData,
      }),
    () => true,
  );
  const session = {
    callId: input.callId,
    sessionId: 'native-session',
    socketEpoch: 'native-socket',
  };
  let turn = 0;
  const send = async (request: string, tool: string, args: Args) => {
    turn += 1;
    challenge = `challenge-${turn}`;
    const owner = {
      ...session,
      delegationId: request,
      responseId: `response-${turn}`,
    };
    await act(async () => {
      DeviceEventEmitter.emit('VoiceRealtimeCommonToolBatch', {
        owner,
        manifestRevision: registration.manifestRevision,
        calls: [
          {
            ...owner,
            name: tool,
            challengeId: challenge,
            toolCallId: `tool-${turn}`,
            args: JSON.stringify(args),
          },
        ],
      });
    });
  };
  conversation.attach(session.callId);
  await act(async () => {
    DeviceEventEmitter.emit('VoiceRealtimeCommonToolsReady', {
      ...session,
      registration,
    });
  });
  return {
    bridge,
    /** Sends one tool call without waiting for a result. */
    send,
    /** Sends one tool call; resolves with the bytes that the call received. */
    async read(request: string, tool: string, args: Args) {
      const settle = bridge.settleLiveCommonConversationResult;
      const before = settle.mock.calls.length;
      await send(request, tool, args);
      await waitFor(() => expect(settle).toHaveBeenCalledTimes(before + 1));
      return settle.mock.calls[before]![2];
    },
    close() {
      conversation.retire();
      NativeModules.VoiceRealtimeModule = priorNative;
      Object.defineProperty(Platform, 'OS', priorPlatform);
    },
  };
}
