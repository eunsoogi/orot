import { act, waitFor } from '@testing-library/react-native';
import { DeviceEventEmitter, NativeModules, Platform } from 'react-native';
import {
  localData,
  memoryTransportFixture,
  statementMemoryRecord,
} from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import {
  createLiveCommonHealthPort,
  canonicalLiveCommonRegistration,
} from '../createLiveCommonHealthPort';
import { liveCommonConversationRun } from '../liveCommonConversationRun';
import { nativeLiveCommonConversation } from '../nativeLiveCommonConversation';
import {
  fakeLiveCommonNative,
  witness,
} from '../testSupport/fakeLiveCommonNative';
import {
  fixture,
  mockAllowedLiveRead,
} from '../testSupport/liveResponsesProtectedFixture';
import { cancelFakeLiveChallenge } from '../testSupport/muteAndResumeLiveCall';

const mockAuthorize = jest.fn();
jest.mock('../../voiceSettings/liveConversationToolsAuthorization', () => ({
  liveConversationToolsAuthorization: (_: unknown, current: () => boolean) => ({
    authorize: mockAuthorize,
    reviewRead: mockAllowedLiveRead,
    isAuthorizationCurrent: current,
  }),
}));

// The stock RN event adapter and Live graph are real. Only the native end,
// consent service, and reviewed-memory storage/ranking ports are synthetic.
test.each(['v4', 'v3', 'denied', 'retired'] as const)(
  'dispatches the registered reviewed-memory read only for a current authorized v4 turn (%s)',
  async mode => {
    const storage = await fixture();
    const { records, assertScoped } = memoryTransportFixture();
    const statement = statementMemoryRecord();
    const { data, eventOrder } = localData([statement, ...records]);
    const { loadMemoryRecords } = data;
    const reproveMemory = jest.spyOn(data.memoryStorage, 'listRecords');
    const policy = mode === 'v3' ? 'common-tools-v3' : 'common-tools-v4';
    const registration = canonicalLiveCommonRegistration({
      ...witness,
      policy,
    });
    const name = 'local-reviewed-memory';
    const owner = {
      callId: 'owned-call',
      sessionId: 'native-session',
      socketEpoch: 'native-socket',
      delegationId: 'native-delegation',
      responseId: 'native-response',
    };
    const challengeId = 'reviewed-memory-turn';
    const call = {
      ...owner,
      name,
      challengeId,
      toolCallId: 'native-tool',
      args: JSON.stringify({ query: 'synthetic-preference-lookup' }),
    };
    let release!: () => void;
    const held = new Promise<void>(resolve => {
      release = resolve;
    });
    const readMemory = jest.fn(async () => {
      if (mode === 'retired') await held;
      return loadMemoryRecords();
    });
    const openData = jest.fn(async () => ({
      ...(await storage.openData()),
      memoryStorage: data.memoryStorage,
      loadMemoryRecords: readMemory,
      rag: data.rag,
    }));
    mockAuthorize
      .mockReset()
      .mockResolvedValue(mode === 'denied' ? 'renewal_required' : 'authorized');
    const bridge = fakeLiveCommonNative();
    bridge.isLiveCommonConversationToolCurrent.mockImplementation(
      (_call, _session, _delegation, _response, challenge) =>
        challenge === challengeId,
    );
    const priorNative = NativeModules.VoiceRealtimeModule;
    const priorPlatform = Object.getOwnPropertyDescriptor(Platform, 'OS')!;
    NativeModules.VoiceRealtimeModule = bridge;
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'ios' });
    let owns = true;
    const run = liveCommonConversationRun(
      () => {
        const native = nativeLiveCommonConversation();
        if (!native) throw new Error('Missing the synthetic native bridge.');
        return createLiveCommonHealthPort({
          native,
          registration,
          settings: {
            kind: 'active',
            commonToolsPolicy: policy,
            current: () => true,
          } as Parameters<typeof createLiveCommonHealthPort>[0]['settings'],
          current: () => owns,
          toolOwnerCurrent: () => owns,
          protectedDataAvailable: async () => true,
          openData,
        });
      },
      () => owns,
    );
    try {
      run.attach(owner.callId);
      // A different invocation from the health-only helper is needed to
      // exercise the reviewed-memory entry rather than just its declaration.
      await act(async () => {
        DeviceEventEmitter.emit('VoiceRealtimeCommonToolsReady', {
          callId: owner.callId,
          sessionId: owner.sessionId,
          socketEpoch: owner.socketEpoch,
          registration,
        });
        DeviceEventEmitter.emit('VoiceRealtimeCommonToolBatch', {
          owner,
          manifestRevision: registration.manifestRevision,
          calls: [call],
        });
      });
      if (mode === 'retired') {
        await waitFor(() => expect(readMemory).toHaveBeenCalledTimes(1));
        await act(async () => {
          owns = false;
          cancelFakeLiveChallenge(owner.callId, challengeId);
          release();
        });
      }
      expect(storage.read).not.toHaveBeenCalled();
      const {
        claimLiveCommonConversationResult: claim,
        settleLiveCommonConversationResult: settle,
      } = bridge;
      if (mode !== 'v4') {
        const reachedStockReader = mode !== 'v3';
        expect(openData).toHaveBeenCalledTimes(mode === 'v3' ? 0 : 1);
        expect(readMemory).toHaveBeenCalledTimes(reachedStockReader ? 1 : 0);
        expect(eventOrder).toEqual(
          mode === 'denied' ? ['index', 'search'] : [],
        );
        expect(claim).not.toHaveBeenCalled();
        expect(settle).not.toHaveBeenCalled();
        if (mode === 'denied') {
          expect(mockAuthorize).toHaveBeenCalledTimes(1);
          expect(reproveMemory).toHaveBeenCalledTimes(2);
        }
        return;
      }
      await waitFor(() => expect(settle).toHaveBeenCalledTimes(1));
      expect(readMemory).toHaveBeenCalledTimes(1);
      expect(eventOrder).toEqual(['index', 'search']);
      expect(reproveMemory).toHaveBeenCalledTimes(3);
      const [callId, settledChallenge, bytes] = settle.mock.calls[0]!;
      expect([callId, settledChallenge]).toEqual([owner.callId, challengeId]);
      expect(claim).toHaveBeenCalledTimes(1);
      expect(claim).toHaveBeenCalledWith(callId, settledChallenge, bytes);
      const payload = JSON.parse(bytes);
      expect(payload).toEqual({
        tool: name,
        complete: expect.any(Boolean),
        items: [
          {
            evidenceId: expect.stringMatching(/^e[0-9]+$/u),
            evidenceRevision: expect.any(String),
            content: expect.stringMatching(/^기억 내용 1, local-id-[0-9]+$/u),
          },
        ],
      });
      expect(mockAuthorize).toHaveBeenCalledTimes(1);
      expect(mockAuthorize).toHaveBeenCalledWith(
        expect.objectContaining({
          recipient: registration.recipient,
          remoteProcessing: true,
          consentScope: expect.objectContaining({
            purpose: 'record_conversation',
            policyVersion: 'local-artifacts-v1',
          }),
          payload: {
            messages: [
              { role: 'tool', toolCallId: call.toolCallId, result: payload },
            ],
          },
        }),
      );
      assertScoped(payload, mockAuthorize.mock.calls);
      expect(bytes).not.toContain(statement.text);
      expect(JSON.stringify(mockAuthorize.mock.calls)).not.toContain(
        statement.text,
      );
      expect(bytes).not.toMatch(
        /memory-private|source-private|native-|synthetic-preference-lookup/u,
      );
    } finally {
      run.retire();
      release();
      NativeModules.VoiceRealtimeModule = priorNative;
      Object.defineProperty(Platform, 'OS', priorPlatform);
      storage.close();
    }
  },
);
