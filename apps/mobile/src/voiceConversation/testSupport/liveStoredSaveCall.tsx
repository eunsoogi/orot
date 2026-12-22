import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, NativeModules, Platform } from 'react-native';
import { mockServices } from './mockLiveSaveServices';
import { mockDevice } from '../../conversationTools/testSupport/mockStoredSaveServices';
import { SettingsConsentReadServicesContext } from '../../agent/execution/SettingsConsentReadServices';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import {
  generatedSaveDeclaration,
  type GeneratedSaveToolId,
} from '../../conversationTools/generatedSaveDeclarations';
import type { ConversationVoiceProps } from '../conversationVoiceDependencies';
import {
  emitFakeLiveReadyBatch,
  fakeLiveCommonNative,
  mockOwnedToolVisibility,
  witness,
} from './fakeLiveCommonNative';
import { openLiveAudioSettingsFixture } from './liveAudioSettingsFixture';
import { LiveEntryWithStockVisibility } from './LiveEntryWithStockVisibility';
import {
  displayedOriginal,
  storedSaveOriginal,
  type StoredSaveOriginal,
} from '../../conversationTools/testSupport/storedSaveOriginals';

/** Start a call on the shipping entry, port, native wrapper and on-screen
 * confirmation, over a synthetic transport and a real test database. */
export async function liveStoredSaveCall(
  tool: GeneratedSaveToolId,
  run: (call: {
    readonly original: StoredSaveOriginal;
    show(messages: StoredSaveOriginal['messages']): void;
    readonly native: ReturnType<typeof fakeLiveCommonNative>;
    readonly callId: string;
    ask(challenge: string): Promise<void>;
    replaceChallenge(challenge: string): void;
    results(): unknown[];
    confirmation(): Promise<void>;
    transition: ReturnType<typeof mockOwnedToolVisibility>['transition'];
    setLease(lease: { id: string; version: number } | undefined): void;
  }) => Promise<void>,
) {
  const phase = AppState.currentState;
  const previousNative = NativeModules.VoiceRealtimeModule;
  const os = Object.getOwnPropertyDescriptor(Platform, 'OS')!;
  Object.defineProperty(Platform, 'OS', { configurable: true, value: 'ios' });
  AppState.currentState = 'active';
  const visibility = mockOwnedToolVisibility(
    mockDevice.protection,
    mockDevice.subscribeProtection,
  );
  const audio = openLiveAudioSettingsFixture();
  const original = await storedSaveOriginal(tool);
  const { storage } = original;
  const { store, show, setLease } = displayedOriginal(original);
  mockServices.openData.mockReset().mockResolvedValue({
    ...localData([]).data,
    openConversationArtifactStorage: async () => storage,
  });
  mockServices.settings.mockResolvedValue({
    kind: 'active',
    credentialEpoch: witness.credentialEpoch,
    nativeGrant: witness,
    commonToolsPolicy: 'common-tools-v4',
    current: () => true,
    subscribe: () => () => {},
  });
  let challengeId = '';
  const native = fakeLiveCommonNative();
  native.isLiveCommonConversationToolCurrent.mockImplementation(
    (_1, _2, _3, _4, challenge) => challenge === challengeId,
  );
  NativeModules.VoiceRealtimeModule = native;
  const onSend = jest.fn();
  try {
    await audio.seed({ audio: true, tool: false, wrongRecipient: false });
    const view = await render(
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
        <LiveEntryWithStockVisibility
          sessionId={1}
          selectionRevision={1}
          busy={false}
          photoPending={false}
          store={store as unknown as ConversationVoiceProps['store']}
          resolveSelectedAi={jest.fn()}
          onSend={onSend}
        />
      </SettingsConsentReadServicesContext.Provider>,
    );
    try {
      await fireEvent.press(screen.getByTestId('conversation-voice-control'));
      await waitFor(() => expect(native.openLiveCall).toHaveBeenCalledTimes(1));
      const [callId, , , { commonToolsRegistration: registration }] =
        native.openLiveCall.mock.calls[0]!;
      if (!registration) throw new Error('The call registered no tools.');
      const { enum: targets } =
        generatedSaveDeclaration(tool)!.parameters.properties.target;
      await run({
        original,
        show,
        setLease,
        native,
        callId,
        async ask(challenge) {
          challengeId = challenge;
          await act(async () => {
            emitFakeLiveReadyBatch(callId, registration, challenge, {
              name: tool,
              args: JSON.stringify({ target: targets[0] }),
            });
          });
        },
        replaceChallenge(challenge) {
          challengeId = challenge;
        },
        results: () =>
          native.settleLiveCommonConversationResult.mock.calls.map(
            ([, , bytes]) => JSON.parse(bytes),
          ),
        async confirmation() {
          expect(await screen.findByTestId('voice-action-save')).toBeTruthy();
          expect(await original.saved()).toEqual([]);
        },
        transition: visibility.transition,
      });
      // A save on a call never becomes a typed request.
      expect(onSend).not.toHaveBeenCalled();
    } finally {
      await view.unmount();
    }
  } finally {
    visibility.restore();
    Object.defineProperty(Platform, 'OS', os);
    AppState.currentState = phase;
    NativeModules.VoiceRealtimeModule = previousNative;
    audio.close();
    original.close();
  }
}
