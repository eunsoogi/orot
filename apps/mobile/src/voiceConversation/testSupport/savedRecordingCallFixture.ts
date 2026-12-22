import { act, waitFor } from '@testing-library/react-native';
import { DeviceEventEmitter, NativeModules, Platform } from 'react-native';
import { createLiveHealthProofLease } from '../../healthEvidence/healthContext/liveHealthProofLease';
import type { SqlDatabase } from '@orot/storage';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import {
  canonicalLiveCommonRegistration,
  createLiveCommonHealthPort,
} from '../createLiveCommonHealthPort';
import { liveCommonConversationRun } from '../liveCommonConversationRun';
import { liveConversationReadCatalog } from '../liveConversationReadCatalog';
import { nativeLiveCommonConversation } from '../nativeLiveCommonConversation';
import { fakeLiveCommonNative, witness } from './fakeLiveCommonNative';

export const recordingToolName = 'local-saved-recording-transcript';
type Payload = {
  tool: string;
  items: { evidenceId: string; evidenceRevision: string; content: string }[];
  complete: boolean;
  unavailable?: true;
};

/** One synthetic call: the native events, port and graph are the shipped
 * ones; only the native module, its transport and the consent store are fake. */
export async function withRecordingCall(
  data: AiFeatureLocalData,
  database: SqlDatabase,
  run: (call: {
    /** Sends one tool call; resolves with the settled result, if any. */
    say(request: string, input: Record<string, string>): Promise<Payload>;
    send(request: string, input: Record<string, string>): Promise<void>;
    bridge: ReturnType<typeof fakeLiveCommonNative>;
  }) => Promise<void>,
) {
  const noIO = async (): Promise<never> => {
    throw new Error('A recording read must not open another source');
  };
  const borrowLiveHealthProof = createLiveHealthProofLease(
    database,
    owner => owner === database,
  );
  const openData = async () => ({
    ...data,
    borrowLiveHealthProof,
    readHealthContext: noIO,
    summaryArtifactDiscovery: noIO,
    conversationArtifactDiscovery: noIO,
    researchArtifactDiscovery: noIO,
  });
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
        openData,
      }),
    () => true,
  );
  const session = {
    callId: 'owned-call',
    sessionId: 'native-session',
    socketEpoch: 'native-socket',
  };
  let turn = 0;
  const send = async (request: string, input: Record<string, string>) => {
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
            name: recordingToolName,
            challengeId: challenge,
            toolCallId: `tool-${turn}`,
            args: JSON.stringify({ query: 'synthetic transcript', ...input }),
          },
        ],
      });
    });
  };
  try {
    conversation.attach(session.callId);
    await act(async () => {
      DeviceEventEmitter.emit('VoiceRealtimeCommonToolsReady', {
        ...session,
        registration,
      });
    });
    await run({
      bridge,
      send,
      async say(request, input) {
        const settle = bridge.settleLiveCommonConversationResult;
        const before = settle.mock.calls.length;
        await send(request, input);
        await waitFor(() => expect(settle).toHaveBeenCalledTimes(before + 1));
        const bytes = settle.mock.calls[before]![2];
        // The JS result contract accepts exactly what the call sends.
        expect(
          liveConversationReadCatalog.acceptsResult(recordingToolName, bytes),
        ).toBe(true);
        return JSON.parse(bytes);
      },
    });
  } finally {
    conversation.retire();
    NativeModules.VoiceRealtimeModule = priorNative;
    Object.defineProperty(Platform, 'OS', priorPlatform);
  }
}
