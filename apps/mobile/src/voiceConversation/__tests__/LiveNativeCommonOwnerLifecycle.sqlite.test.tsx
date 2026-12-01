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
import { fixture as protectedFixture } from '../testSupport/liveResponsesProtectedFixture';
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
  'lock',
  'call-ended',
] as const)(
  'shared Live tool ownership follows audio and protection: %s',
  async mode => {
    const audio = openLiveAudioSettingsFixture();
    const storage = await protectedFixture();
    const previous = [
      AppState.currentState,
      NativeModules.VoiceRealtimeModule,
    ] as const;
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
      commonToolsPolicy: 'common-tools-v3',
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
    // Keep audio consent stable so the route change is the only invalidation.
    const consentServices = {
      resolveOwner: async () => ({
        slot: 'voice' as const,
        domain: 'model' as const,
        identity: audio.identity,
        isCurrent: () => true,
      }),
      readGrant: audio.repo.read,
    };
    const view = (sessionId: number) => (
      <SettingsConsentReadServicesContext.Provider value={consentServices}>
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
        await waitFor(() =>
          expect(
            native.settleLiveCommonConversationResult,
          ).toHaveBeenCalledTimes(1),
        );
        expect(
          native.retireLiveCommonConversationResult,
        ).not.toHaveBeenCalled();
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
        if (mode === 'route-retired') {
          await act(() => transition('background'));
          expect(native.stopRealtimeCall).not.toHaveBeenCalled();
          // The selected chat and native activation can outlive their owning route.
          routeOwned = false;
          await result.rerender(view(1));
          expect(native.stopRealtimeCall).toHaveBeenCalledWith(callId);
        } else if (mode === 'lock' || mode === 'call-ended') {
          await act(() => transition('background'));
          expect(
            native.retireLiveCommonConversationResult,
          ).not.toHaveBeenCalled();
          await act(() => {
            if (mode === 'lock') {
              lock();
            } else emitFakeLiveSystemCall(callId, false);
          });
        } else if (mode === 'stop')
          await fireEvent.press(screen.getByTestId('voice-call-end'));
        else if (mode === 'navigate') {
          selected = 2;
          await result.rerender(view(2));
        } else await act(() => transition('background'));
        expect(native.retireLiveCommonConversationResult).toHaveBeenCalledWith(
          callId,
          'prior',
        );
        if (mode === 'navigate') {
          selected = 1;
          await result.rerender(view(1));
        } else if (mode === 'background') await act(() => transition('active'));
        await act(() => {
          finish?.(true); // The late native result cannot reattach the old owner.
          emit('prior');
          activeChallenge = 'fresh-after-revoke';
          if (['lock', 'call-ended', 'route-retired'].includes(mode))
            emit(activeChallenge);
        });
        expect(native.claimLiveCommonConversationResult).toHaveBeenCalledTimes(
          1,
        );
        expect(native.settleLiveCommonConversationResult).toHaveBeenCalledTimes(
          1,
        );
        expect(mockOpenData).toHaveBeenCalledTimes(1);
        expect(onSend).not.toHaveBeenCalled();
      } finally {
        await result.unmount();
      }
    } finally {
      restore();
      Object.defineProperty(Platform, 'OS', os);
      AppState.currentState = previous[0];
      NativeModules.VoiceRealtimeModule = previous[1];
      audio.close();
      storage.close();
    }
  },
);
