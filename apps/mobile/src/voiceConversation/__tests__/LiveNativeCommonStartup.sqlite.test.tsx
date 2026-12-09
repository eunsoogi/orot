import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { DeviceEventEmitter, NativeModules } from 'react-native';
import { liveCommonCatalog } from '../liveConversationReadCatalog';
import { SettingsConsentReadServicesContext } from '../../agent/execution/SettingsConsentReadServices';
import { liveVoiceModelId as mockLiveVoiceModelId } from '../../agent/execution/liveVoiceSettingsIdentity';
import { liveCommonTimingFixture } from '../testSupport/liveCommonTimingFixture';
import { openLiveAudioSettingsFixture } from '../testSupport/liveAudioSettingsFixture';
import { fixture as protectedFixture } from '../testSupport/liveResponsesProtectedFixture';
import { LiveConversationVoiceEntry } from '../LiveConversationVoiceEntry';
import type { ConversationVoiceProps } from '../conversationVoiceDependencies';
import {
  assertFakeLiveCommonSuccessor,
  assertFakeLiveCommonResult,
  emitFakeLiveCommonBatch,
  fakeLiveCommonNative,
  witness,
} from '../testSupport/fakeLiveCommonNative';
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
const mockSettings = jest.fn();
const mockAuthorize = jest.fn();
const mockOpenData = jest.fn();
const mockProtection = jest.fn(async () => true);
jest.mock('../../voiceSettings/voiceSettingsStore', () => ({
  voiceSettingsStore: { subscribe: () => () => {} },
}));
jest.mock('../../voiceSettings/liveResponsesSettings', () => ({
  loadLiveResponsesSettings: (...args: unknown[]) => mockSettings(...args),
}));
jest.mock('../../voiceSettings/liveConversationToolsAuthorization', () => ({
  liveConversationToolsAuthorization: (
    _settings: unknown,
    current: () => boolean,
  ) => ({
    authorize: mockAuthorize,
    isAuthorizationCurrent: current,
  }),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: () => ({
    bridgeAvailable: true,
    protectedDataAvailable: mockProtection,
    subscribe: () => () => {},
  }),
}));
jest.mock('../../voiceSettings/liveVoicePreferencesKeychain', () => ({
  loadLiveCallSettings: async () => ({
    model: mockLiveVoiceModelId,
    apiKey: 'synthetic-no-network-key',
    credentialEpoch: 'c'.repeat(64),
    preferences: { schema: 1, language: 'auto', voice: 'default' },
  }),
}));
jest.mock('../../aiFeatures/integration/localData', () => ({
  openAiFeatureLocalData: () => mockOpenData(),
}));
test.each([
  'valid',
  'wrong-ack',
  'replaced-socket',
  'entry-socket',
  'no-common-grant',
  'old-v2-grant',
  'source-denied',
  'stop-in-queue',
  'successor-before-promise',
  'successor-revoked',
  'predecessor-failed',
] as const)(
  'production Live start and completed native V3 batch preserve exact proof: %s',
  async mode => {
    const audio = openLiveAudioSettingsFixture();
    const storage = await protectedFixture();
    const timings = liveCommonTimingFixture();
    timings.instrument(mode, mockProtection, storage.read);
    mockOpenData.mockReset().mockResolvedValue(await storage.openData());
    mockAuthorize.mockReset().mockImplementation(async () => {
      if (mode === 'source-denied') storage.revokeDbOwner();
      return 'authorized';
    });
    const legacy = mode === 'old-v2-grant';
    const noTools = legacy || mode === 'no-common-grant';
    mockSettings.mockResolvedValue({
      kind: 'active',
      credentialEpoch: witness.credentialEpoch,
      nativeGrant: witness,
      ...(legacy ? { aggregatePolicy: 'headless-v2' } : {}),
      commonToolsPolicy: noTools ? undefined : 'common-tools-v4',
      current: () => true,
      subscribe: () => () => {},
    });
    let finishNative: ((value: boolean) => void) | undefined;
    const queued =
      mode === 'successor-before-promise' ||
      mode === 'successor-revoked' ||
      mode === 'predecessor-failed';
    let activeChallenge = 'ch';
    let awaitingFirst = true;
    const native = fakeLiveCommonNative(() => {
      if ((!queued && mode !== 'stop-in-queue') || !awaitingFirst)
        return Promise.resolve(true);
      awaitingFirst = false;
      return new Promise<boolean>(resolve => {
        finishNative = resolve;
      });
    });
    native.isLiveCommonConversationToolCurrent.mockImplementation(
      (_1, _2, _3, _4, challenge) => challenge === activeChallenge,
    );
    NativeModules.VoiceRealtimeModule = native;
    const store = {
      getSnapshot: () => ({ activeId: 1, sessions: [{ id: 1 }] }),
      photoDrafts: { get: () => ({ status: 'empty' }) },
    } as unknown as ConversationVoiceProps['store'];
    const onSend = jest.fn();
    const settleResult = native.settleLiveCommonConversationResult;
    const claimResult = native.claimLiveCommonConversationResult;
    const retireResult = native.retireLiveCommonConversationResult;
    const stringify =
      mode === 'valid' ? jest.spyOn(JSON, 'stringify') : undefined;
    try {
      await audio.seed({ audio: true, tool: false, wrongRecipient: false });
      const result = await render(
        <SettingsConsentReadServicesContext.Provider
          value={{
            resolveOwner: async () => ({
              slot: 'voice',
              domain: 'model',
              identity: audio.identity,
              isCurrent: () => true,
            }),
            readGrant: audio.repo.read,
          }}
        >
          <LiveConversationVoiceEntry
            sessionId={1}
            selectionRevision={1}
            busy={false}
            photoPending={false}
            store={store}
            resolveSelectedAi={jest.fn()}
            onSend={onSend}
          />
        </SettingsConsentReadServicesContext.Provider>,
      );
      try {
        await fireEvent.press(screen.getByTestId('conversation-voice-control'));
        await waitFor(() =>
          expect(native.openLiveCall).toHaveBeenCalledTimes(1),
        );
        const [callId, , , { commonToolsRegistration }] =
          native.openLiveCall.mock.calls[0]!;
        if (noTools) {
          expect(commonToolsRegistration).toBeUndefined();
          expect(mockOpenData).not.toHaveBeenCalled();
          return;
        }
        expect(commonToolsRegistration).toMatchObject({
          ...witness,
          policy: 'common-tools-v4',
        });
        expect(
          commonToolsRegistration.tools.map((tool: { name: string }) => tool.name),
        ).toEqual(
          liveCommonCatalog('common-tools-v4').manifest.tools.map(
            tool => tool.name,
          ),
        );
        await act(() => {
          DeviceEventEmitter.emit('VoiceRealtimeState', {
            callId,
            phase: 'listening',
          });
          DeviceEventEmitter.emit('VoiceRealtimeCommonToolsReady', {
            callId,
            sessionId: 'native-session',
            socketEpoch:
              mode === 'replaced-socket' ? 'other-socket' : 'native-socket',
            registration:
              mode === 'wrong-ack'
                ? { ...commonToolsRegistration, manifestRevision: 'wrong' }
                : commonToolsRegistration,
          });
          emitFakeLiveCommonBatch(
            callId,
            commonToolsRegistration!,
            'ch',
            undefined,
            mode === 'entry-socket' ? 'other-socket' : undefined,
          );
        });
        if (mode === 'valid' || mode === 'stop-in-queue' || queued) {
          await waitFor(() => expect(settleResult).toHaveBeenCalledTimes(1));
          const { id, challenge } = assertFakeLiveCommonResult(native);
          if (stringify) {
            const wire = settleResult.mock.calls[0]?.[2];
            const { results } = stringify.mock;
            const matches = results.filter(entry => entry.value === wire);
            expect(matches.length).toBe(2);
          }
          if (queued)
            await assertFakeLiveCommonSuccessor({
              mode,
              callId,
              registration: commonToolsRegistration!,
              native,
              finish: finishNative,
              waiting: timings.holdQueue,
              current: value => {
                activeChallenge = value;
              },
            });
          if (mode === 'stop-in-queue') {
            expect(retireResult).not.toHaveBeenCalled();
            await fireEvent.press(screen.getByTestId('voice-call-end'));
            expect(retireResult).toHaveBeenCalledWith(id, challenge);
            await act(() => {
              finishNative?.(false);
            });
            expect(settleResult).toHaveBeenCalledTimes(1);
          }
        } else {
          if (mode === 'source-denied')
            await waitFor(() => expect(mockAuthorize).toHaveBeenCalled());
          else expect(mockOpenData).not.toHaveBeenCalled();
          if (mode.endsWith('-socket'))
            expect(mockAuthorize).not.toHaveBeenCalled();
          expect(claimResult).not.toHaveBeenCalled();
          expect(settleResult).not.toHaveBeenCalled();
        }
        if (mode === 'valid' || mode === 'stop-in-queue')
          expect(mockOpenData).toHaveBeenCalledTimes(1);
        await timings.verify(mode);
        expect(onSend).not.toHaveBeenCalled();
        expect(
          screen.queryByTestId('live-tool-confirmation-inline'),
        ).toBeNull();
      } finally {
        await result.unmount();
      }
    } finally {
      stringify?.mockRestore();
      timings.restore();
      audio.close();
      storage.close();
    }
  },
);
