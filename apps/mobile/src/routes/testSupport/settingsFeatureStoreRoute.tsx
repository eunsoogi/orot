import {
  createConsentAuthority,
  type ConsentAuthorityState,
} from '../../agent/execution/consentAuthority';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { createAppleSelectionOption } from '../../providers/selection/options';
import { SettingsProviderRoute } from '../SettingsProviderRoute';

// Keep the real Voice store and inject the host SQLite reader in place of the
// native module's lazy import, which the standard Jest runner cannot load.
jest.mock('../../voiceSettings/voiceSettingsStore', () => {
  const { createVoiceSettingsStore } = jest.requireActual(
    '../../voiceSettings/createVoiceSettingsStore',
  );
  const { apiCredentialMutation, beginVoiceSettingsMutation } =
    jest.requireActual('../../voiceSettings/voiceConsentIdentity');
  const { currentVoicePairAuthorities } = jest.requireActual(
    '../../voiceSettings/voicePairAuthorities',
  );
  const { readSettingsVoicePairSelection: readFixtureVoicePair } =
    jest.requireActual('../../storage/settingsVoicePairSelection');
  const { openLocalAgentMemoryDatabase: openFixtureDatabase } =
    jest.requireMock('../../storage/secureDatabase');
  return {
    voiceSettingsStore: createVoiceSettingsStore({
      service: 'synthetic-settings-voice',
      beginSettingsMutation: beginVoiceSettingsMutation,
      beginCredentialMutation: () => apiCredentialMutation.begin(),
      readVoicePairActive: currentVoicePairAuthorities,
      readVoicePairSelection: async () =>
        readFixtureVoicePair(await openFixtureDatabase()),
    }),
  };
});
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: () => undefined,
}));
jest.mock('../../storage/settingsConsentAuthority', () => ({
  settingsConsentAuthority: jest.fn(),
}));
jest.mock('../../storage/settingsConsentRepository', () => ({
  settingsConsentRepository: jest.fn(),
}));
export function featureSettingsRoute(realSelectionStore = false) {
  return (
    <SettingsProviderRoute
      actions={
        {
          route: { key: 'synthetic-settings', name: 'settings-provider' },
          onBack: jest.fn(async () => {}),
          push: jest.fn(),
        } as never
      }
      onSelectionCommitted={jest.fn()}
      serviceDependencies={
        {
          selectedAi: {
            selectionStore: realSelectionStore
              ? providerSelectionStore
              : {
                  load: async () => null,
                  save: jest.fn(),
                  clear: jest.fn(),
                },
            chatGPTServices: {
              listAccounts: async () => [],
              listModels: jest.fn(),
              signIn: jest.fn(),
              signOut: jest.fn(),
              cancelSignIn: jest.fn(),
            },
            loadAppleOption: async () =>
              createAppleSelectionOption('available', 4096),
          },
        } as never
      }
    />
  );
}

export function installWritableSettingsAuthorities() {
  let generation = 0;
  const slots = new Map<string, ReturnType<typeof createConsentAuthority>>();
  jest.mocked(settingsConsentAuthority).mockImplementation(slot => {
    const exact = slots.get(slot);
    if (exact) return exact;
    let state: ConsentAuthorityState | null = null;
    const authority = createConsentAuthority(
      {
        read: async () => state,
        write: async next => {
          state = next;
        },
      },
      () => (++generation).toString(16).padStart(64, '0'),
    );
    slots.set(slot, authority);
    return authority;
  });
}

export function mockSettingsRandom() {
  let sequence = 0;
  return jest
    .spyOn(globalThis.crypto, 'getRandomValues')
    .mockImplementation(target => {
      (target as Uint8Array).fill(++sequence);
      return target;
    });
}
