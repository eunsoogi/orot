import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, NativeModules, Platform } from 'react-native';
import { SettingsConsentReadServicesContext } from '../../agent/execution/SettingsConsentReadServices';
import { liveVoiceModelId as mockLiveVoiceModelId } from '../../agent/execution/liveVoiceSettingsIdentity';
import { openLiveAudioSettingsFixture } from '../testSupport/liveAudioSettingsFixture';
import * as mockProtected from '../testSupport/liveResponsesProtectedFixture';
import { LiveEntryWithStockVisibility } from '../testSupport/LiveEntryWithStockVisibility';
import type { ConversationVoiceProps } from '../conversationVoiceDependencies';
import {
  emitFakeLiveReadyBatch,
  emitFakeLiveSystemCall,
  fakeLiveCommonNative,
  witness,
  assertBackgroundOwnedTool,
  mockOwnedToolVisibility,
} from '../testSupport/fakeLiveCommonNative';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
const mockSettings = jest.fn();
const mockAuthorize = jest.fn();
const mockOpenData = jest.fn();
const mockProtection = jest.fn();
const mockSubscribeProtection = jest.fn();
jest.mock('../../voiceSettings/voiceSettingsStore', () => ({
  voiceSettingsStore: { subscribe: () => () => {} },
}));
jest.mock('../../voiceSettings/liveResponsesSettings', () => ({
  loadLiveResponsesSettings: (...args: unknown[]) => mockSettings(...args),
}));
jest.mock('../../voiceSettings/liveConversationToolsAuthorization', () => ({
  liveConversationToolsAuthorization: (_: unknown, current: () => boolean) => ({
    authorize: mockAuthorize,
    reviewRead: mockProtected.mockAllowedLiveRead,
    isAuthorizationCurrent: current,
  }),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: () => ({
    bridgeAvailable: true,
    protectedDataAvailable: mockProtection,
    subscribe: mockSubscribeProtection,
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
  'stop',
  'background',
  'navigate',
  'callkit-background',
  'route-retired',
  'audio-consent-revoked',
  'lock',
  'call-ended',
] as const)(
  'shared Live tool ownership follows audio and protection: %s',
  async mode => {
    const audio = openLiveAudioSettingsFixture();
    const storage = await mockProtected.fixture();
    const previousState = AppState.currentState;
    const previousNative = NativeModules.VoiceRealtimeModule;
    const os = Object.getOwnPropertyDescriptor(Platform, 'OS')!;
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'ios' });
    AppState.currentState = 'active';
    const { transition, lock, restore } = mockOwnedToolVisibility(
      mockProtection,
      mockSubscribeProtection,
    );
    mockOpenData.mockReset().mockResolvedValue(await storage.openData());
    mockAuthorize.mockReset().mockResolvedValue('authorized');
    mockSettings.mockResolvedValue({
      kind: 'active',
      credentialEpoch: witness.credentialEpoch,
      nativeGrant: witness,
      commonToolsPolicy: 'common-tools-v4',
      current: () => true,
      subscribe: () => () => {},
    });
    let finish: ((value: boolean) => void) | undefined;
    let activeChallenge = 'prior';
    const native = fakeLiveCommonNative(() =>
      activeChallenge === 'prior'
        ? new Promise<boolean>(resolve => {
            finish = resolve;
          })
        : Promise.resolve(true),
    );
    native.isLiveCommonConversationToolCurrent.mockImplementation(
      (_first, _second, _third, _fourth, challenge) =>
        challenge === activeChallenge,
    );
    const {
      claimLiveCommonConversationResult: claimResult,
      retireLiveCommonConversationResult: retireResult,
      settleLiveCommonConversationResult: settleResult,
    } = native;
    NativeModules.VoiceRealtimeModule = native;
    let selected = 1;
    const store = {
      getSnapshot: () => ({
        activeId: selected,
        sessions: [{ id: 1 }, { id: 2 }],
      }),
      photoDrafts: { get: () => ({ status: 'empty' }) },
    } as unknown as ConversationVoiceProps['store'];
    const onSend = jest.fn();
    let routeOwned = true;
    const audioOwner = new AbortController();
    const { signal } = audioOwner;
    const services = {
      resolveOwner: async () => ({
        slot: 'voice' as const,
        domain: 'model' as const,
        identity: audio.identity,
        isCurrent: () => !signal.aborted,
        subscribeInvalidation(listener: () => void) {
          signal.addEventListener('abort', listener);
          return () => signal.removeEventListener('abort', listener);
        },
      }),
      readGrant: audio.repo.read,
    };
    const view = (sessionId: number) => (
      <SettingsConsentReadServicesContext.Provider value={services}>
        <LiveEntryWithStockVisibility
          sessionId={sessionId}
          selectionRevision={1}
          busy={false}
          photoPending={false}
          isEntryCurrent={() => routeOwned}
          store={store}
          resolveSelectedAi={jest.fn()}
          onSend={onSend}
        />
      </SettingsConsentReadServicesContext.Provider>
    );
    try {
      await audio.seed({ audio: true, tool: false, wrongRecipient: false });
      const result = await render(view(1));
      const navigate = (id: number) => {
        selected = id;
        return result.rerender(view(id));
      };
      try {
        await fireEvent.press(screen.getByTestId('conversation-voice-control'));
        await waitFor(() =>
          expect(native.openLiveCall).toHaveBeenCalledTimes(1),
        );
        const [callId, , , { commonToolsRegistration: registration }] =
          native.openLiveCall.mock.calls[0]!;
        if (!registration)
          throw new Error('Expected ordinary V3 startup registration');
        const emit = (challenge: string) =>
          emitFakeLiveReadyBatch(callId, registration, challenge);
        await act(() => {
          emitFakeLiveSystemCall(
            mode === 'background' ? 'different-native-call' : callId,
            true,
          );
          emit('prior');
        });
        await waitFor(() => expect(settleResult).toHaveBeenCalledTimes(1));
        expect(retireResult).not.toHaveBeenCalled();
        if (mode === 'callkit-background') {
          await assertBackgroundOwnedTool({
            native,
            callId,
            finish,
            transition,
            emit,
            setChallenge: value => {
              activeChallenge = value;
            },
          });
          expect(onSend).not.toHaveBeenCalled();
          return;
        }
        const revokedAudio = mode === 'audio-consent-revoked';
        const retired = mode === 'route-retired' || revokedAudio;
        const lockedOrEnded = mode === 'lock' || mode === 'call-ended';
        if (retired || lockedOrEnded) await act(() => transition('background'));
        if (retired) {
          expect(native.stopRealtimeCall).not.toHaveBeenCalled();
          if (revokedAudio)
            await act(async () => {
              await audio.repo.clear();
              audioOwner.abort();
            });
          else {
            routeOwned = false;
            await result.rerender(view(1));
          }
          expect(native.stopRealtimeCall).toHaveBeenCalledWith(callId);
        } else if (lockedOrEnded) {
          expect(retireResult).not.toHaveBeenCalled();
          await act(() =>
            mode === 'lock' ? lock() : emitFakeLiveSystemCall(callId, false),
          );
        } else if (mode === 'stop')
          await fireEvent.press(screen.getByTestId('voice-call-end'));
        else if (mode === 'navigate') await navigate(2);
        else await act(() => transition('background'));
        expect(retireResult).toHaveBeenCalledWith(callId, 'prior');
        if (mode === 'navigate') await navigate(1);
        else if (mode === 'background') await act(() => transition('active'));
        await act(() => {
          finish?.(true); // The late native result cannot reattach the old owner.
          emit('prior');
          activeChallenge = 'fresh-after-revoke';
          if (revokedAudio) emitFakeLiveSystemCall(callId, true);
          if (retired || lockedOrEnded) emit(activeChallenge);
        });
        expect(claimResult).toHaveBeenCalledTimes(1);
        expect(settleResult).toHaveBeenCalledTimes(1);
        expect(mockOpenData).toHaveBeenCalledTimes(1);
        expect(onSend).not.toHaveBeenCalled();
      } finally {
        await result.unmount();
      }
    } finally {
      restore();
      Object.defineProperty(Platform, 'OS', os);
      AppState.currentState = previousState;
      NativeModules.VoiceRealtimeModule = previousNative;
      audio.close();
      storage.close();
    }
  },
);
