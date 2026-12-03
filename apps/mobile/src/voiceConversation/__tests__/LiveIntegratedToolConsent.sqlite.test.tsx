import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert, AppState, NativeModules, Platform } from 'react-native';
import { getGenericPassword } from 'react-native-keychain';
import { SettingsConsentReadServicesContext } from '../../agent/execution/SettingsConsentReadServices';
import { liveVoiceModelId } from '../../agent/execution/liveVoiceSettingsIdentity';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { createLiveConversationToolsSettingsFixture } from '../../voiceSettings/testSupport/liveConversationToolsSettingsFixture';
import {
  prepareIntegratedReadReplacement,
  saveIntegratedVoicePair,
} from '../testSupport/saveIntegratedVoicePair';
import { canonicalLiveCommonRegistration } from '../createLiveCommonHealthPort';
import { ConversationVoiceEntry } from '../ConversationVoiceEntry';
import type { ConversationVoiceProps } from '../conversationVoiceDependencies';
import {
  assertFakeLiveCommonResult,
  emitFakeLiveReadyBatch,
  fakeLiveCommonNative,
} from '../testSupport/fakeLiveCommonNative';
import { fixture as protectedFixture } from '../testSupport/liveResponsesProtectedFixture';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../storage/settingsConsentAuthority', () => ({
  settingsConsentAuthority: jest.fn(),
}));
jest.mock('../../storage/settingsConsentRepository', () => ({
  settingsConsentRepository: jest.fn(),
}));
jest.mock('../../agent/execution/settingsConsentCredential', () => ({
  settingsConsentCredential: jest.fn(),
}));
jest.mock('../../voiceSettings/voiceSettingsStore', () => ({
  voiceSettingsStore: {
    load: jest.fn(),
    subscribe: () => () => {},
    accountRevisionMatches: jest.fn(),
    liveCredentials: jest.fn(),
    loadCommittedVoicePair: jest.fn(),
    stageVoicePair: jest.fn(),
    activateVoicePair: jest.fn(),
    captureVoicePairPublication: jest.fn(),
  },
}));
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device' },
  getGenericPassword: jest.fn(),
  resetGenericPassword: jest.fn(),
  setGenericPassword: jest.fn(),
}));
jest.mock('../../voiceSettings/liveVoicePreferencesKeychain', () => ({
  loadLiveCallSettings: async () => {
    const { voiceSettingsStore: store } = jest.requireMock(
      '../../voiceSettings/voiceSettingsStore',
    ) as typeof import('../../voiceSettings/voiceSettingsStore');
    return {
      ...(await store.liveCredentials()),
      preferences: { schema: 1, language: 'auto', voice: 'default' },
    };
  },
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: () => ({
    bridgeAvailable: true,
    protectedDataAvailable: async () => true,
    subscribe: () => () => {},
  }),
}));
const mockOpenData = jest.fn();
jest.mock('../../aiFeatures/integration/localData', () => ({
  openAiFeatureLocalData: () => mockOpenData(),
}));

test.each([
  'granted',
  'native-catalog-rejected',
  'missing',
  'mismatched',
  'stale',
  'revoked',
  'model-replaced-after-read',
  'account-replaced-after-read',
] as const)(
  'stock Live route enforces integrated tool consent without inline review: %s',
  async mode => {
    const settings = createLiveConversationToolsSettingsFixture();
    const data = await protectedFixture();
    const native = fakeLiveCommonNative();
    if (mode === 'native-catalog-rejected')
      native.attestLiveCommonConversationTurn.mockReturnValue(false);
    const originalNative = NativeModules.VoiceRealtimeModule;
    const originalPhase = AppState.currentState;
    const originalOS = Object.getOwnPropertyDescriptor(Platform, 'OS')!;
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'ios' });
    AppState.currentState = 'active';
    NativeModules.VoiceRealtimeModule = native;
    mockOpenData.mockReset().mockResolvedValue(await data.openData());
    jest.mocked(voiceSettingsStore.load).mockResolvedValue({
      mode: 'openai-api',
      model: liveVoiceModelId,
      hasApiKey: true,
    });
    const onSend = jest.fn();
    const store = {
      getSnapshot: () => ({ activeId: 1, sessions: [{ id: 1 }] }),
      photoDrafts: { get: () => ({ status: 'empty' }) },
    } as unknown as ConversationVoiceProps['store'];
    try {
      await saveIntegratedVoicePair(mode !== 'missing');
      const audio = await settings.store.read('voice', 'model');
      const tools = await settings.store.read('voice-responses', 'model');
      if (!audio || !tools) throw new Error('Expected published voice pair');
      const generation = tools.identity.authorityGeneration;
      const marker =
        'com.orot.mobile.live-conversation-tools-policy.v3.' + generation;
      if (mode === 'mismatched') {
        const row = settings.keychain.get(marker);
        if (!row) throw new Error('Expected committed common tool marker');
        const value = JSON.parse(row.password) as Record<string, unknown>;
        settings.keychain.set(marker, {
          ...row,
          password: JSON.stringify({ ...value, recipient: 'Another service' }),
        });
      }
      alert.mockClear();
      const witness = {
        backendModel: tools.identity.modelId,
        generation,
        grantID: generation + '-model',
        credentialEpoch: audio.identity.credentialEpoch,
        voiceGeneration: audio.identity.authorityGeneration,
      };
      native.readLiveCommonConversationToolsWitness.mockResolvedValue(witness);
      const view = await render(
        <SettingsConsentReadServicesContext.Provider
          value={{
            resolveOwner: async () => ({
              slot: 'voice',
              domain: 'model',
              identity: audio.identity,
              isCurrent: () => true,
            }),
            readGrant: settings.store.read,
          }}
        >
          <ConversationVoiceEntry
            sessionId={1}
            selectionRevision={0}
            busy={false}
            photoPending={false}
            store={store}
            resolveSelectedAi={jest.fn()}
            onSend={onSend}
          />
        </SettingsConsentReadServicesContext.Provider>,
      );
      try {
        await fireEvent.press(
          await screen.findByTestId('conversation-voice-control'),
        );
        await waitFor(() =>
          expect(native.openLiveCall).toHaveBeenCalledTimes(1),
        );
        const [callId, model, , { commonToolsRegistration }] =
          native.openLiveCall.mock.calls[0]!;
        expect(model).toBe(liveVoiceModelId);
        expect(commonToolsRegistration?.tools.map(tool => tool.name)).toEqual(
          mode === 'missing' || mode === 'mismatched'
            ? undefined
            : ['local-health-context'],
        );
        const registration =
          commonToolsRegistration ?? canonicalLiveCommonRegistration(witness);
        if (mode === 'stale') {
          // A registration captured at startup must reprove the device marker.
          expect(settings.keychain.delete(marker)).toBe(true);
          jest.mocked(getGenericPassword).mockClear();
        }
        if (mode === 'revoked') await settings.responses.revoke();
        const verifyReadReplacement = mode === 'native-catalog-rejected' ? undefined : prepareIntegratedReadReplacement(mode, {
          settings,
          read: data.read,
          marker,
          grant: tools,
          native,
          callId,
          registration,
        });
        await act(async () =>
          emitFakeLiveReadyBatch(callId, registration, mode),
        );
        expect(screen.getByTestId('voice-call-end')).toBeVisible();
        if (mode === 'granted' || mode === 'native-catalog-rejected') {
          await waitFor(() =>
            expect(native.attestLiveCommonConversationTurn).toHaveBeenCalledTimes(1),
          );
          expect(native.attestLiveCommonConversationTurn.mock.calls[0]?.slice(0, 6)).toEqual([
            callId, 'native-session', 'delegation-' + mode, 'response-' + mode, mode, 'tool-' + mode,
          ]);
          expect(JSON.parse(native.attestLiveCommonConversationTurn.mock.calls[0]![6])).toEqual(
            registration.tools.map(tool => ({ ...tool, canonicalId: tool.name })),
          );
        }
        if (mode === 'granted') {
          await waitFor(() =>
            expect(
              native.settleLiveCommonConversationResult,
            ).toHaveBeenCalledTimes(1),
          );
          expect(assertFakeLiveCommonResult(native).challenge).toBe(mode);
          expect(data.read).toHaveBeenCalled();
        } else {
          if (mode === 'native-catalog-rejected') {
            expect(mockOpenData).toHaveBeenCalled();
            expect(data.read).not.toHaveBeenCalled();
          } else if (verifyReadReplacement) {
            await verifyReadReplacement();
          } else if (mode === 'stale') {
            // The outbound check must read the cleared marker after local evidence.
            await waitFor(() =>
              expect(getGenericPassword).toHaveBeenCalledWith(
                expect.objectContaining({ service: marker }),
              ),
            );
            expect(data.read).toHaveBeenCalled();
          } else {
            expect(mockOpenData).not.toHaveBeenCalled();
            expect(data.read).not.toHaveBeenCalled();
          }
          expect(
            native.claimLiveCommonConversationResult,
          ).not.toHaveBeenCalled();
          expect(
            native.settleLiveCommonConversationResult,
          ).not.toHaveBeenCalled();
        }
        expect(
          screen.queryByTestId('live-tool-confirmation-inline'),
        ).toBeNull();
        expect(screen.queryByTestId('inference-disclosure-allow')).toBeNull();
        expect(alert).not.toHaveBeenCalled();
        expect(onSend).not.toHaveBeenCalled();
      } finally {
        await view.unmount();
      }
    } finally {
      alert.mockRestore();
      NativeModules.VoiceRealtimeModule = originalNative;
      AppState.currentState = originalPhase;
      Object.defineProperty(Platform, 'OS', originalOS);
      data.close();
      settings.db.close();
    }
  },
);
