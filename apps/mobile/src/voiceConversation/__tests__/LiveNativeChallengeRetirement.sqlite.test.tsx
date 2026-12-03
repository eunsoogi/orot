import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import {
  AppState,
  DeviceEventEmitter,
  NativeModules,
  Platform,
} from 'react-native';
import { SettingsConsentReadServicesContext } from '../../agent/execution/SettingsConsentReadServices';
import { liveVoiceModelId as mockLiveVoiceModelId } from '../../agent/execution/liveVoiceSettingsIdentity';
import { t } from '../../i18n';
import {
  canonicalLiveCommonRegistration,
  createLiveCommonHealthPort,
} from '../createLiveCommonHealthPort';
import { LiveConversationVoiceEntry } from '../LiveConversationVoiceEntry';
import type { ConversationVoiceProps } from '../conversationVoiceDependencies';
import { nativeLiveCommonConversation } from '../nativeLiveCommonConversation';
import {
  emitFakeLiveCommonBatch,
  emitFakeLiveReadyBatch,
  fakeLiveCommonNative,
  assertFakeLiveCommonResult,
  witness,
} from '../testSupport/fakeLiveCommonNative';
import { fixture } from '../testSupport/liveResponsesProtectedFixture';
import { openLiveAudioSettingsFixture } from '../testSupport/liveAudioSettingsFixture';
import {
  cancelFakeLiveChallenge,
  muteAndResumeLiveCall,
} from '../testSupport/muteAndResumeLiveCall';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../voiceSettings/voiceSettingsStore', () => ({
  voiceSettingsStore: { subscribe: () => () => {} },
}));
jest.mock('../../voiceSettings/liveVoicePreferencesKeychain', () => ({
  loadLiveCallSettings: async () => ({
    model: mockLiveVoiceModelId,
    apiKey: 'synthetic-no-network-key',
    credentialEpoch: 'c'.repeat(64),
    preferences: { schema: 1, language: 'auto', voice: 'default' },
  }),
}));

jest.mock('../../voiceSettings/liveConversationToolsAuthorization', () => ({
  liveConversationToolsAuthorization: (
    _settings: unknown,
    current: () => boolean,
  ) => ({
    authorize: async () => 'authorized',
    isAuthorizationCurrent: current,
  }),
}));

test.each([
  'stock-read',
  'prepare-settlement',
  'mute-during-read',
  'stop-before-settlement',
] as const)(
  'native retirement frees only the superseded local turn: %s',
  async held => {
    const storage = await fixture();
    const audio = openLiveAudioSettingsFixture();
    const priorNative = NativeModules.VoiceRealtimeModule;
    const phase = AppState.currentState;
    const os = Object.getOwnPropertyDescriptor(Platform, 'OS')!;
    AppState.currentState = 'active';
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'ios' });
    const bridge = fakeLiveCommonNative();
    let challenge = 'current';
    bridge.isLiveCommonConversationToolCurrent.mockImplementation(
      (_call, _session, _delegation, _response, id) => id === challenge,
    );
    NativeModules.VoiceRealtimeModule = bridge;
    const registration = canonicalLiveCommonRegistration(witness);
    let release!: () => void;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    const stock = storage.read.getMockImplementation();
    if (!stock) throw new Error('Missing the actual stock reader.');
    let signal: AbortSignal | undefined;
    let stockFinished: Promise<unknown> | undefined;
    const stopsCall = held === 'stop-before-settlement';
    if (held !== 'prepare-settlement' && !stopsCall)
      storage.read.mockImplementationOnce(async (...args) => {
        signal = args[2];
        const finished = gate.then(() => stock(...args));
        stockFinished = finished.catch(error => error);
        return finished;
      });
    const native = nativeLiveCommonConversation();
    if (!native) throw new Error('Missing the fixture native bridge.');
    const port = createLiveCommonHealthPort({
      native,
      registration,
      settings: {
        kind: 'active',
        commonToolsPolicy: 'common-tools-v3',
        current: () => true,
      } as Parameters<typeof createLiveCommonHealthPort>[0]['settings'],
      current: () => true,
      toolOwnerCurrent: () => true,
      protectedDataAvailable: async () => true,
      openData: storage.openData,
    });
    const beforeSettlement = port.prepareSettlement.bind(port);
    let holdSettlement = held === 'prepare-settlement' || stopsCall;
    const common = {
      ...port,
      async prepareSettlement(
        ...args: Parameters<typeof port.prepareSettlement>
      ) {
        if (holdSettlement) {
          holdSettlement = false;
          signal = args[1];
          stockFinished = gate;
          await gate;
        }
        return beforeSettlement(...args);
      },
    };
    const store = {
      getSnapshot: () => ({ activeId: 1, sessions: [{ id: 1 }] }),
      photoDrafts: { get: () => ({ status: 'empty' }) },
    } as unknown as ConversationVoiceProps['store'];
    let view: Awaited<ReturnType<typeof render>> | undefined;
    try {
      await audio.seed({ audio: true, tool: false, wrongRecipient: false });
      view = await render(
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
            selectionRevision={0}
            busy={false}
            photoPending={false}
            store={store}
            resolveSelectedAi={jest.fn()}
            onSend={jest.fn()}
            liveCommonTools={common}
          />
        </SettingsConsentReadServicesContext.Provider>,
      );
      await fireEvent.press(screen.getByTestId('conversation-voice-control'));
      await waitFor(() => expect(bridge.openLiveCall).toHaveBeenCalledTimes(1));
      const [callId] = bridge.openLiveCall.mock.calls[0]!;
      await act(() => {
        emitFakeLiveReadyBatch(callId, registration, challenge);
      });
      await waitFor(() => expect(signal).toBeDefined());
      if (stopsCall) {
        await fireEvent.press(screen.getByTestId('voice-call-end'));
        expect(signal?.aborted).toBe(true);
        await act(async () => {
          release();
          await stockFinished;
        });
        expect(bridge.closeLiveCall).toHaveBeenCalledTimes(1);
        expect(bridge.claimLiveCommonConversationResult).not.toHaveBeenCalled();
        expect(
          bridge.settleLiveCommonConversationResult,
        ).not.toHaveBeenCalled();
        return;
      }
      const state = (livePhase: 'processing' | 'speaking' | 'listening') =>
        DeviceEventEmitter.emit('VoiceRealtimeState', {
          callId,
          phase: livePhase,
        });
      await act(() => state('processing'));
      expect(
        screen.getByText(t('ragConversation.voice.processing')),
      ).toBeVisible();
      const cancel = (challengeId: string) =>
        cancelFakeLiveChallenge(callId, challengeId);
      await act(() => cancel('foreign'));
      expect(signal?.aborted).toBe(false);
      if (held === 'mute-during-read')
        await muteAndResumeLiveCall(bridge, callId, () => signal);
      await act(() => {
        challenge = 'retired';
        cancel('current');
        state('listening');
        // The resumed voice turn still arrives under the original native call ID.
        DeviceEventEmitter.emit('VoiceRealtimeTranscript', {
          callId,
          itemId: 'resumed-voice-turn',
          role: 'user',
          text: 'Synthetic follow-up spoken turn',
        });
      });
      expect(signal?.aborted).toBe(true);
      const listening = t('ragConversation.voice.listeningAutomatically');
      expect(screen.getByText(listening)).toBeVisible();
      expect(
        screen.getByLabelText(
          t('realtimeDisplay.user') + ': Synthetic follow-up spoken turn',
        ),
      ).toBeVisible();
      await act(() => {
        challenge = 'successor';
        emitFakeLiveCommonBatch(callId, registration, challenge);
      });
      // A stuck, superseded stock read must not block a new turn on the same call.
      await waitFor(() =>
        expect(bridge.settleLiveCommonConversationResult).toHaveBeenCalledTimes(
          1,
        ),
      );
      expect(assertFakeLiveCommonResult(bridge)).toEqual({
        id: callId,
        challenge: 'successor',
      });
      await expect(
        bridge.settleLiveCommonConversationResult.mock.results[0]?.value,
      ).resolves.toBe(true);
      await act(() => state('speaking'));
      expect(
        screen.getByText(t('ragConversation.voice.speaking')),
      ).toBeVisible();
      await act(() => state('listening'));
      expect(screen.getByText(listening)).toBeVisible();
      const currentReads = storage.read.mock.calls.length;
      expect(currentReads).toBeGreaterThan(1);
      await act(async () => {
        release();
        await stockFinished;
      });
      expect(storage.read).toHaveBeenCalledTimes(currentReads);
      expect(bridge.claimLiveCommonConversationResult).toHaveBeenCalledTimes(1);
      expect(bridge.settleLiveCommonConversationResult).toHaveBeenCalledTimes(
        1,
      );
      expect(bridge.closeLiveCall).not.toHaveBeenCalled();
      expect(bridge.stopRealtimeCall).not.toHaveBeenCalled();
      expect(bridge.openLiveCall).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('voice-call-end')).toBeVisible();
    } finally {
      await view?.unmount();
      release();
      await stockFinished;
      AppState.currentState = phase;
      Object.defineProperty(Platform, 'OS', os);
      NativeModules.VoiceRealtimeModule = priorNative;
      audio.close();
      storage.close();
    }
  },
);
