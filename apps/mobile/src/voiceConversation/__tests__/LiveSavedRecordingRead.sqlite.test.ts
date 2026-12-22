import { act, waitFor } from '@testing-library/react-native';
import {
  Alert,
  DeviceEventEmitter,
  NativeModules,
  Platform,
} from 'react-native';
import {
  chosen,
  chosenTime,
  removeRecording,
  transcripts,
  withSavedRecordings,
} from '../../conversationTools/testSupport/savedRecordingFixture';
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
import {
  fakeLiveCommonNative,
  witness,
} from '../testSupport/fakeLiveCommonNative';

const mockAuthorize = jest.fn();
const mockReview = jest.fn();
jest.mock('../../voiceSettings/liveConversationToolsAuthorization', () => ({
  liveConversationToolsAuthorization: (_: unknown, current: () => boolean) => ({
    authorize: mockAuthorize,
    reviewRead: mockReview,
    isAuthorizationCurrent: current,
  }),
}));

const inCall = { protectedReads: true };
const name = 'local-saved-recording-transcript';
type Payload = {
  tool: string;
  items: { evidenceId: string; evidenceRevision: string; content: string }[];
  complete: boolean;
  unavailable?: true;
};

/** One synthetic call: the native events, port and graph are the shipped
 * ones; only the native module, its transport and the consent store are fake. */
async function withCall(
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
            name,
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
        expect(liveConversationReadCatalog.acceptsResult(name, bytes)).toBe(
          true,
        );
        return JSON.parse(bytes);
      },
    });
  } finally {
    conversation.retire();
    NativeModules.VoiceRealtimeModule = priorNative;
    Object.defineProperty(Platform, 'OS', priorPlatform);
  }
}

beforeEach(() => {
  mockAuthorize.mockReset().mockResolvedValue('authorized');
  mockReview.mockReset().mockImplementation(async ({ request, current }) => ({
    status: 'allowed',
    current,
    request,
  }));
});

test('a call that names one saved recording gets its transcript as evidence', () =>
  withSavedRecordings(
    (data, database) =>
      withCall(data, database, async ({ say }) => {
        const result = await say('request-1', { title: '무릎 재활' });
        expect(result).toEqual({
          tool: name,
          complete: expect.any(Boolean),
          items: [
            {
              evidenceId: expect.stringMatching(/^e\d+$/u),
              evidenceRevision: expect.any(String),
              content: expect.stringContaining(transcripts[chosen]),
            },
          ],
        });
        expect(JSON.stringify(result)).not.toContain('audio-source');
      }),
    inCall,
  ));

test('two matches return candidates only, until the user answers in the next request', () =>
  withSavedRecordings(
    (data, database) =>
      withCall(data, database, async ({ say }) => {
        const read = jest.spyOn(data, 'readCandidates');
        const asked = await say('request-1', { title: '재활 상담' });
        expect(asked.complete).toBe(false);
        expect(asked.items).toHaveLength(2);
        for (const item of asked.items)
          expect(Object.keys(JSON.parse(item.content))).toEqual([
            'type',
            'title',
            'recordedAt',
            'durationSeconds',
          ]);
        expect(JSON.stringify(asked)).not.toContain('Synthetic transcript');
        const answer = { title: '무릎 재활 상담', recordedAt: chosenTime };
        const again = await say('request-1', answer);
        expect(again.items.map(item => item.content)).toEqual(
          asked.items.map(item => item.content),
        );
        expect(read).not.toHaveBeenCalled();
        const answered = await say('request-2', answer);
        expect(answered.items).toHaveLength(1);
        expect(answered.items[0]!.content).toContain(transcripts[chosen]);
      }),
    { ...inCall, otherTitle: '무릎 재활 상담' },
  ));

test('without recipient consent nothing is read, sent or asked during the call', () =>
  withSavedRecordings(
    (data, database) =>
      withCall(data, database, async ({ send, bridge }) => {
        mockReview.mockResolvedValue({ status: 'missing' });
        const alert = jest.spyOn(Alert, 'alert');
        const find = jest.spyOn(data, 'findSavedRecordings' as never);
        const read = jest.spyOn(data, 'readCandidates');
        await send('request-1', { title: '무릎 재활' });
        await waitFor(() => expect(mockReview).toHaveBeenCalledTimes(1));
        await act(async () => {
          await new Promise<void>(resolve => setImmediate(resolve));
        });
        expect(find).not.toHaveBeenCalled();
        expect(read).not.toHaveBeenCalled();
        expect(mockAuthorize).not.toHaveBeenCalled();
        expect(alert).not.toHaveBeenCalled();
        for (const sent of [
          bridge.claimLiveCommonConversationResult,
          bridge.settleLiveCommonConversationResult,
        ])
          expect(sent).not.toHaveBeenCalled();
        alert.mockRestore();
      }),
    inCall,
  ));

test('a deleted recording is unavailable, not empty', () =>
  withSavedRecordings(
    (data, database) =>
      withCall(data, database, async ({ say }) => {
        await removeRecording(database, chosen);
        expect(await say('request-1', { title: '무릎 재활' })).toEqual({
          tool: name,
          items: [],
          complete: false,
          unavailable: true,
        });
      }),
    inCall,
  ));

test('a recording without a transcript is unavailable, not empty', () =>
  withSavedRecordings(
    (data, database) =>
      withCall(data, database, async ({ say }) => {
        expect(await say('request-1', { title: '무릎 재활' })).toEqual({
          tool: name,
          items: [],
          complete: false,
          unavailable: true,
        });
      }),
    { ...inCall, withoutTranscript: true },
  ));

test('only an empty, incomplete result can say its source was unavailable', () => {
  const accepts = (body: object) =>
    liveConversationReadCatalog.acceptsResult(
      name,
      JSON.stringify({ tool: name, items: [], complete: false, ...body }),
    );
  const item = { evidenceId: 'e1', evidenceRevision: 'r1', content: 'x' };
  expect(accepts({})).toBe(true);
  expect(accepts({ unavailable: true })).toBe(true);
  expect(accepts({ unavailable: false })).toBe(false);
  expect(accepts({ unavailable: true, complete: true })).toBe(false);
  expect(accepts({ unavailable: true, items: [item] })).toBe(false);
  expect(accepts({ unavailable: true, reason: 'x' })).toBe(false);
});
