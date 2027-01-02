import type { ComponentProps } from 'react';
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
import { mockServices } from './mockLiveSaveServices';
import { mockDevice } from '../../storage/testSupport/mockStoredSaveServices';
import { SettingsConsentReadServicesContext } from '../../agent/execution/SettingsConsentReadServices';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import {
  emitFakeLiveReadyBatch,
  fakeLiveCommonNative,
  mockOwnedToolVisibility,
  witness,
} from './fakeLiveCommonNative';
import { openLiveAudioSettingsFixture } from './liveAudioSettingsFixture';
import { LiveEntryWithStockVisibility } from './LiveEntryWithStockVisibility';

export interface LiveSaveCall {
  readonly native: ReturnType<typeof fakeLiveCommonNative>;
  readonly callId: string;
  /** The app receives one line of the user's own speech, or a grown line. */
  say(text: string, item?: string): Promise<void>;
  /** The call model asks for one tool under a new native challenge. */
  ask(tool: string, args: object, challenge: string): Promise<void>;
  replaceChallenge(challenge: string): void;
  results(): unknown[];
  /** The challenge and status of each save the call could not settle. */
  reports(): (readonly [challenge: string, status: string])[];
  transition: ReturnType<typeof mockOwnedToolVisibility>['transition'];
  /** The device locks and its protected data closes. */
  lock(): void;
  unlock(): void;
  /** The conversation renders again, as any change around the call makes it. */
  rerender(selectionRevision?: number): Promise<void>;
  /** Settings no longer grants the call's audio. */
  withdrawConsent(): void;
}

/** Start a call on the shipping entry, port, native wrapper and on-screen
 * confirmation, over a synthetic transport and the caller's test database. */
export async function openLiveSaveCall(
  input: {
    readonly store: ConversationSessions;
    readonly data: Partial<AiFeatureLocalData>;
    /** The consent version of the call; the current one unless named. */
    readonly policy?: typeof witness.policy;
  },
  run: (call: LiveSaveCall) => Promise<void>,
) {
  const grant = { ...witness, policy: input.policy ?? witness.policy };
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
  mockServices.openData
    .mockReset()
    .mockResolvedValue({ ...localData([]).data, ...input.data });
  mockServices.settings.mockResolvedValue({
    kind: 'active',
    credentialEpoch: grant.credentialEpoch,
    nativeGrant: grant,
    commonToolsPolicy: grant.policy,
    current: () => true,
    subscribe: () => () => {},
  });
  let challengeId = '';
  const native = fakeLiveCommonNative();
  native.readLiveCommonConversationToolsWitness.mockResolvedValue(grant);
  native.isLiveCommonConversationToolCurrent.mockImplementation(
    (_1, _2, _3, _4, challenge) => challenge === challengeId,
  );
  NativeModules.VoiceRealtimeModule = native;
  const onSend = jest.fn();
  const resolveSelectedAi = jest.fn();
  try {
    await audio.seed({ audio: true, tool: false, wrongRecipient: false });
    let granted = true;
    const grantListeners = new Set<() => void>();
    const services: ComponentProps<
      typeof SettingsConsentReadServicesContext.Provider
    >['value'] = {
      resolveOwner: async () => ({
        slot: 'voice',
        domain: 'model',
        identity: audio.identity,
        isCurrent: () => granted,
        subscribeInvalidation(listener) {
          grantListeners.add(listener);
          return () => grantListeners.delete(listener);
        },
      }),
      readGrant: audio.repo.read,
    };
    // A new element each time; React skips one it has already rendered.
    const entry = (selectionRevision = 1) => (
      <SettingsConsentReadServicesContext.Provider value={services}>
        <LiveEntryWithStockVisibility
          sessionId={1}
          selectionRevision={selectionRevision}
          busy={false}
          photoPending={false}
          store={input.store}
          resolveSelectedAi={resolveSelectedAi}
          onSend={onSend}
        />
      </SettingsConsentReadServicesContext.Provider>
    );
    const view = await render(entry());
    try {
      await fireEvent.press(screen.getByTestId('conversation-voice-control'));
      await waitFor(() => expect(native.openLiveCall).toHaveBeenCalledTimes(1));
      const [callId, , , { commonToolsRegistration: registration }] =
        native.openLiveCall.mock.calls[0]!;
      if (!registration) throw new Error('The call registered no tools.');
      await run({
        native,
        callId,
        async say(text, item = 'observed-1') {
          await act(async () => {
            DeviceEventEmitter.emit('VoiceRealtimeState', {
              callId,
              phase: 'listening',
            });
            DeviceEventEmitter.emit('VoiceRealtimeTranscript', {
              callId,
              itemId: item,
              role: 'user',
              text,
            });
          });
        },
        async ask(tool, args, challenge) {
          challengeId = challenge;
          await act(async () => {
            emitFakeLiveReadyBatch(callId, registration, challenge, {
              name: tool,
              args: JSON.stringify(args),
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
        reports: () =>
          native.reportLiveCommonConversationSave.mock.calls.map(
            ([id, challenge, status]) => {
              expect(id).toBe(callId);
              return [challenge, status] as const;
            },
          ),
        transition: visibility.transition,
        lock: visibility.lock,
        unlock: visibility.unlock,
        async rerender(selectionRevision) {
          await view.rerender(entry(selectionRevision));
        },
        withdrawConsent() {
          granted = false;
          for (const listener of [...grantListeners]) listener();
        },
      });
      // A save on a call never becomes a typed request.
      expect(onSend).not.toHaveBeenCalled();
      // The chosen Conversation model takes no part, so it cannot change a save.
      expect(resolveSelectedAi).not.toHaveBeenCalled();
    } finally {
      await view.unmount();
    }
  } finally {
    visibility.restore();
    Object.defineProperty(Platform, 'OS', os);
    AppState.currentState = phase;
    NativeModules.VoiceRealtimeModule = previousNative;
    audio.close();
  }
}
