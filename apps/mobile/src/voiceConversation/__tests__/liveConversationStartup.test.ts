import { waitFor } from '@testing-library/react-native';
import { AppState, NativeModules, Platform } from 'react-native';
import {
  resolveSelectedAiProvider,
  type SelectedAiResolution,
} from '../../aiFeatures/integration/provider';
import { createConsentAuthority } from '../../agent/execution/consentAuthority';
import { settingsConsentCredential } from '../../agent/execution/settingsConsentCredential';
import { settingsConsentRecipient } from '../../agent/execution/settingsConsentRecipient';
import { settingsSearchGrants } from '../../agent/execution/settingsSearchGrants';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import { settingsConsentRepository } from '../../storage/settingsConsentRepository';
import { loadLiveResponsesSettings } from '../../voiceSettings/liveResponsesSettings';
import { liveModel } from '../../voiceSettings/liveVoicePreferences';
import { bindLiveCommonConversationStartup } from '../liveCommonConversationStartup';
import { nativeLiveVoice } from '../nativeRealtimeVoice';
import { createRealtimeVoiceSession } from '../realtimeVoiceSession';
import {
  fakeLiveCommonNative,
  witness,
} from '../testSupport/fakeLiveCommonNative';
import {
  registeredLiveConversationTools,
  searchGatedLiveConversationTools,
} from '../liveConversationToolPolicy';

jest.mock('../../aiFeatures/integration/provider', () => ({
  ...jest.requireActual('../../aiFeatures/integration/provider'),
  resolveSelectedAiProvider: jest.fn(),
}));
jest.mock('../../agent/execution/settingsConsentCredential', () => ({
  settingsConsentCredential: jest.fn(),
}));
jest.mock('../../providers/selection/keychainSelectionStore', () => ({
  ...jest.requireActual('../../providers/selection/keychainSelectionStore'),
  providerSelectionStore: { load: jest.fn(), liveWitness: () => () => true },
}));
jest.mock('../../storage/settingsConsentAuthority', () => ({
  settingsConsentAuthority: jest.fn(),
}));
jest.mock('../../storage/settingsConsentRepository', () => ({
  settingsConsentRepository: jest.fn(),
}));
jest.mock('../../voiceSettings/liveResponsesSettings', () => ({
  ...jest.requireActual('../../voiceSettings/liveResponsesSettings'),
  loadLiveResponsesSettings: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: () => ({
    bridgeAvailable: true,
    protectedDataAvailable: async () => true,
    subscribe: () => () => {},
  }),
}));

test('opens v5 audio once with its saved tools while the model catalog is pending', async () => {
  const v5 = {
    ...witness,
    backendModel: 'gpt-6-sol',
    policy: 'common-tools-v5',
  } as const;
  const active = {
    version: 1 as const,
    status: 'active' as const,
    generation: 'd'.repeat(64),
  };
  const selection = {
    providerId: 'chatgpt-plan:synthetic:gpt-6-luna',
    modelId: 'gpt-6-luna',
  };
  const grants = settingsSearchGrants(
    {
      ...selection,
      recipient: settingsConsentRecipient(selection.providerId)!,
      authorityGeneration: active.generation,
      credentialEpoch: 'saved-model-credential',
    },
    { web: true, medical: true },
  );
  jest.mocked(providerSelectionStore.load).mockResolvedValue(selection);
  jest
    .mocked(settingsConsentAuthority)
    .mockReturnValue(
      createConsentAuthority(
        { read: async () => active, write: async () => {} },
        () => active.generation,
      ),
    );
  jest.mocked(settingsConsentRepository).mockResolvedValue({
    read: async (_slot, domain) =>
      grants.find(row => row.domain === domain)?.grant ?? null,
  } as Awaited<ReturnType<typeof settingsConsentRepository>>);
  jest.mocked(settingsConsentCredential).mockResolvedValue({
    epoch: 'saved-model-credential',
    isCurrent: () => true,
    subscribe: () => () => {},
  });
  jest.mocked(loadLiveResponsesSettings).mockResolvedValue({
    kind: 'active',
    commonToolsPolicy: v5.policy,
    credentialEpoch: v5.credentialEpoch,
    nativeGrant: v5,
    current: () => true,
    subscribe: () => () => {},
  });

  const bridge = fakeLiveCommonNative();
  bridge.readLiveCommonConversationToolsWitness.mockResolvedValue(v5);
  const catalog = Promise.withResolvers<SelectedAiResolution>();
  jest.mocked(resolveSelectedAiProvider).mockReturnValue(catalog.promise);
  const pending = resolveSelectedAiProvider();
  const originalNative = NativeModules.VoiceRealtimeModule;
  const originalPhase = AppState.currentState;
  const platformOS = Object.getOwnPropertyDescriptor(Platform, 'OS')!;
  Object.defineProperty(Platform, 'OS', { configurable: true, value: 'ios' });
  AppState.currentState = 'active';
  NativeModules.VoiceRealtimeModule = bridge;

  let session: ReturnType<typeof createRealtimeVoiceSession> | undefined;
  const common = bindLiveCommonConversationStartup({
    readState: () => session?.getState(),
    ownsSystemCall: () => false,
    current: () => true,
    credentials: async () => ({
      model: liveModel,
      apiKey: 'synthetic',
      credentialEpoch: v5.credentialEpoch,
      preferences: { schema: 1, language: 'auto', voice: 'default' },
    }),
  });
  try {
    session = createRealtimeVoiceSession({
      native: nativeLiveVoice(undefined, common.registration)!,
      model: liveModel,
      liveAudioOnly: true,
      sessionId: 1,
      credentials: common.credentials,
      isCurrent: () => true,
      changed: () => {},
      transcript: () => {},
    });
    session.start();
    await waitFor(() => expect(bridge.openLiveCall).toHaveBeenCalledTimes(1));
    expect(resolveSelectedAiProvider).toHaveBeenCalledTimes(1);
    const registration =
      bridge.openLiveCall.mock.calls[0]![3].commonToolsRegistration;
    expect(registration?.tools.map(tool => tool.name)).toEqual([
      ...registeredLiveConversationTools,
      ...searchGatedLiveConversationTools,
    ]);
    catalog.resolve({ status: 'unavailable' });
    await pending;
    expect(bridge.openLiveCall).toHaveBeenCalledTimes(1);
  } finally {
    catalog.resolve({ status: 'unavailable' });
    common.retire();
    session?.dispose();
    NativeModules.VoiceRealtimeModule = originalNative;
    AppState.currentState = originalPhase;
    Object.defineProperty(Platform, 'OS', platformOS);
  }
});
