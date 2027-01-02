import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert, AppState } from 'react-native';
import { SettingsConsentReadServicesContext } from '../../agent/execution/SettingsConsentReadServices';
import * as live from '../../providers/selection/liveVoiceTransport';
import { liveModel } from '../../voiceSettings/liveVoicePreferences';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { ConversationVoiceEntry } from '../ConversationVoiceEntry';
import type { ConversationVoiceProps } from '../conversationVoiceDependencies';
import { openLiveAudioSettingsFixture } from '../testSupport/liveAudioSettingsFixture';
import { mockNative } from '../testSupport/realtimeNativeEventsFixture';
import { voiceConversationCapability } from '../voiceConversationCapability';

jest.mock('../../navigation/MeasuredNavigationSurface', () =>
  require('../../../test-support/safeAreaMock').safeAreaMock(),
);
jest.mock('../../voiceSettings/voiceSettingsStore', () => ({
  voiceSettingsStore: { load: jest.fn(), subscribe: () => () => {} },
}));

// A synthetic adapter replaces both the credential reader and the native
// transport. The real selector, grant lookup and session still own startup.
test.each([
  'bound',
  'unbound',
  'unavailable',
  'denied',
  'changed model',
] as const)('Live uses only the selected audio port: %s', async scenario => {
  const saved = {
    mode: 'openai-api',
    model: liveModel,
    hasApiKey: true,
  } as const;
  const audio = openLiveAudioSettingsFixture();
  const original = AppState.currentState;
  AppState.currentState = 'active';
  jest.clearAllMocks();
  const create = jest.fn(() =>
    scenario === 'unavailable' ? null : mockNative,
  );
  const credentials = jest.fn<
    ReturnType<live.LiveVoiceTransport['credentials']>,
    []
  >(async () => {
    // The saved-pair reader rejects a changed model before returning credentials.
    if (scenario === 'changed model') throw new Error('Live selection changed');
    return {
      model: liveModel,
      apiKey: 'synthetic-voice-fixture',
      credentialEpoch: audio.epoch,
      preferences: { schema: 1, language: 'auto', voice: 'default' } as const,
    };
  });
  const port = { create, credentials, model: liveModel };
  const bind = live.bindLiveVoiceTransport;
  jest
    .spyOn(live, 'bindLiveVoiceTransport')
    .mockImplementation(selection =>
      bind(selection, scenario === 'unbound' ? null : port),
    );
  jest.mocked(voiceSettingsStore.load).mockResolvedValue(saved);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const readGrant = jest.fn(audio.repo.read);
  const resolveSelectedAi = jest.fn();
  const store = {
    getSnapshot: () => ({ activeId: 1, sessions: [{ id: 1 }] }),
    photoDrafts: { get: () => ({ status: 'empty' }) },
  } as unknown as ConversationVoiceProps['store'];
  try {
    await audio.seed({
      audio: scenario !== 'denied',
      tool: false,
      wrongRecipient: false,
    });
    expect(voiceConversationCapability(saved).mode).toBe(
      scenario === 'unbound' ? 'unsupported-model' : 'live-audio-only',
    );
    const view = await render(
      <SettingsConsentReadServicesContext.Provider
        value={{
          resolveOwner: async () => ({
            slot: 'voice',
            domain: 'model',
            identity: audio.identity,
            isCurrent: () => true,
          }),
          readGrant,
        }}
      >
        <ConversationVoiceEntry
          store={store}
          sessionId={1}
          busy={false}
          photoPending={false}
          selectionRevision={0}
          resolveSelectedAi={resolveSelectedAi}
          onSend={jest.fn()}
        />
      </SettingsConsentReadServicesContext.Provider>,
    );
    try {
      const start = await screen.findByTestId('conversation-voice-control');
      expect(credentials).not.toHaveBeenCalled();
      expect(mockNative.open).not.toHaveBeenCalled();
      await fireEvent.press(start);
      const enabled = scenario !== 'unbound' && scenario !== 'unavailable';
      if (scenario === 'bound') {
        await waitFor(() => expect(mockNative.open).toHaveBeenCalledTimes(1));
        expect(mockNative.open).toHaveBeenCalledWith(
          expect.any(String),
          liveModel,
          'synthetic-voice-fixture',
          '',
          false,
          expect.objectContaining({ voice: 'default' }),
          expect.any(Function),
        );
      } else {
        if (scenario === 'changed model')
          await waitFor(() => expect(credentials).toHaveBeenCalledTimes(1));
        if (scenario === 'denied')
          await waitFor(() => expect(readGrant).toHaveBeenCalled());
        expect(mockNative.open).not.toHaveBeenCalled();
      }
      expect(create).toHaveBeenCalledTimes(scenario === 'unbound' ? 0 : 1);
      if (!enabled) expect(readGrant).not.toHaveBeenCalled();
      if (!enabled || scenario === 'denied')
        expect(credentials).not.toHaveBeenCalled();
      expect(resolveSelectedAi).not.toHaveBeenCalled();
    } finally {
      await view.unmount();
    }
  } finally {
    jest.restoreAllMocks();
    AppState.currentState = original;
    audio.close();
  }
});
