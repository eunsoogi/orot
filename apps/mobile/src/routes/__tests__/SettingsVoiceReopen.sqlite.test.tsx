import { systemChoices } from '../../layout/testSupport/systemSelectionTestSupport';
import { openFeatureModelChoices } from '../testSupport/openFeatureModelChoices';
import '../../../test-support/mocks/deviceKeychain';
import '../../../test-support/mocks/focusedRoute';
import '../../../test-support/mocks/memoryDatabase';
import '../../../test-support/mocks/liveVoiceRuntime';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { setGenericPassword } from 'react-native-keychain';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { createAppleSelectionOption } from '../../providers/selection/options';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { settingsConsentRepository } from '../../storage/settingsConsentRepository';
import { createSettingsConsentStorage } from '../../storage/settingsConsentStorage';
import {
  readSettingsVoicePairSelection,
  writeSettingsVoicePairSelection,
} from '../../storage/settingsVoicePairSelection';
import { liveVoiceModelId } from '../../agent/execution/liveVoiceSettingsIdentity';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { SettingsProviderRoute } from '../SettingsProviderRoute';
import {
  assertFeatureModelRoundTrip,
  installWritableSettingsAuthorities,
  mockSettingsRandom,
} from '../testSupport/featureModelPersistence';
import {
  installSyntheticKeychain,
  key,
  publishSavedPair,
} from '../testSupport/settingsVoiceReopenFixture';
// Keep the real Voice store and inject the host SQLite reader in place of the
// native module's lazy import, which the standard Jest runner cannot load.
jest.mock('../../voiceSettings/voiceSettingsStore', () => {
  const { createVoiceSettingsStore } = jest.requireActual(
    '../../voiceSettings/createVoiceSettingsStore',
  );
  const { apiCredentialMutation, beginVoiceSettingsMutation } = jest.requireActual(
    '../../voiceSettings/voiceConsentIdentity',
  );
  const { currentVoicePairAuthorities } = jest.requireActual(
    '../../voiceSettings/voicePairAuthorities',
  );
  const { readSettingsVoicePairSelection } = jest.requireActual(
    '../../storage/settingsVoicePairSelection',
  );
  const { openLocalAgentMemoryDatabase: openFixtureDatabase } = jest.requireMock(
    '../../storage/secureDatabase',
  );
  return {
    voiceSettingsStore: createVoiceSettingsStore({
      service: 'synthetic-settings-voice',
      beginSettingsMutation: beginVoiceSettingsMutation,
      beginCredentialMutation: () => apiCredentialMutation.begin(),
      readVoicePairActive: currentVoicePairAuthorities,
      readVoicePairSelection: async () =>
        readSettingsVoicePairSelection(await openFixtureDatabase()),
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
function featureSettingsRoute(realSelectionStore = false) {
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
            loadAppleOption: async () => createAppleSelectionOption('available'),
          },
        } as never
      }
    />
  );
}
async function openVoiceModelSettings() {
  const view = await render(featureSettingsRoute());
  await openFeatureModelChoices('voice', 'OpenAI API');
  return view;
}
test.each([
  ['complete catalog', [liveVoiceModelId, 'gpt-6-sol', 'gpt-6-luna'], key],
  ['catalog missing saved tool', [liveVoiceModelId, 'gpt-6-luna'], 'synthetic-replacement-key'],
  ['catalog missing saved speech', ['gpt-6-sol'], key],
] as const)('cold opens the exact saved Voice pair with %s', async (catalog, ids, replacement) => {
  const db = openSqliteTestDatabase(':memory:');
  const store = createSettingsConsentStorage(db.database);
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(db.database);
  jest.mocked(settingsConsentRepository).mockResolvedValue(store);
  const items = installSyntheticKeychain();
  let sequence = 0;
  const random = jest.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation((target) => {
    (target as Uint8Array).fill(++sequence);
    return target;
  });
  const fetch = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network'));
  try {
    const pair = await publishSavedPair(store);
    fetch.mockResolvedValueOnce({
      url: 'https://api.openai.com/v1/models',
      ok: true,
      json: async () => ({ data: ids.map((id) => ({ id })) }),
    } as Response);
    await voiceSettingsStore.refreshDisplayModels(new AbortController().signal);
    fetch.mockClear();
    jest.mocked(setGenericPassword).mockClear();
    let reopened = await openVoiceModelSettings();
    const language = await screen.findByTestId('live-voice-language');
    const voice = screen.getByTestId('live-voice-voice');
    expect(language).toHaveProp('accessibilityValue', { text: '한국어' });
    expect(voice).toHaveProp('accessibilityValue', { text: '노을 (한국어)' });
    expect(screen.getByTestId('voice-feature-model-model')).toHaveProp('accessibilityValue', {
      text: 'GPT-Live-1.1',
    });
    expect(systemChoices('voice-feature-model-model')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: 'GPT-Live-1.1', checked: true, disabled: true }),
      ]),
    );
    const tools = screen.getByTestId('voice-feature-model-tool');
    expect(tools).toHaveProp('accessibilityValue', { text: 'GPT-6 Sol' });
    expect(tools).toBeDisabled();
    expect(screen.queryByTestId('voice-feature-model-tool-choices')).toBeNull();
    const save = screen.getByTestId('voice-settings-save');
    expect(language).toBeDisabled();
    expect(voice).toBeDisabled();
    expect(save).toBeDisabled();
    await fireEvent.press(language);
    await fireEvent.press(save);
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.queryByTestId('inference-disclosure-allow')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    expect(setGenericPassword).not.toHaveBeenCalled();
    expect(await store.read('voice-responses')).toMatchObject({
      identity: {
        credentialEpoch: pair.credentialEpoch,
        modelId: pair.backendModel,
      },
    });
    await fireEvent.press(screen.getByTestId('voice-model-refresh'));
    expect(screen.getByTestId('live-voice-voice')).toBeDisabled();
    expect(screen.getByTestId('voice-settings-save')).toBeDisabled();
    if (catalog === 'catalog missing saved tool') {
      fetch.mockResolvedValueOnce({
        url: 'https://api.openai.com/v1/models',
        ok: true,
        json: async () => ({ data: ids.map((id) => ({ id })) }),
      } as Response);
      await fireEvent.press(screen.getByTestId('voice-model-refresh'));
      const choices = systemChoices('voice-feature-model-tool');
      expect(choices.some((choice) => choice.label === 'GPT-6 Sol')).toBe(false);
      expect(choices.find((choice) => choice.label === 'GPT-6 Luna')?.disabled).not.toBe(true);
      expect(choices.some((choice) => choice.label === 'GPT-6 Luna')).toBe(true);
      expect(screen.getByTestId('voice-feature-model-tool')).toBeEnabled();
      expect(screen.getByTestId('voice-settings-save')).toBeDisabled();
    }
    if (catalog === 'complete catalog') {
      await reopened.unmount();
      // A different protected configuration under the same credential
      // cannot inherit the device candidate's saved preferences.
      await writeSettingsVoicePairSelection(db.database, {
        ...pair,
        backendModel: 'gpt-6-luna',
      });
      const mismatch = await openVoiceModelSettings();
      const unverified = await screen.findByTestId('voice-feature-model-tool');
      expect(unverified).toBeDisabled();
      expect(unverified).not.toHaveProp('accessibilityValue', {
        text: 'GPT-6 Luna',
      });
      expect(screen.queryByTestId('live-voice-language')).toBeNull();
      expect(screen.getByTestId('voice-settings-save')).toBeDisabled();
      await mismatch.unmount();
      await writeSettingsVoicePairSelection(db.database, pair);
      reopened = await openVoiceModelSettings();
      await screen.findByTestId('live-voice-language');
    }
    await act(() => voiceSettingsStore.setAccountKey(replacement));
    expect(screen.queryByTestId('live-voice-language')).toBeNull();
    expect(screen.getByTestId('voice-feature-model-tool')).not.toHaveProp('accessibilityValue', {
      text: 'GPT-6 Sol',
    });
    await reopened.unmount();
    const newOwner = await openVoiceModelSettings();
    expect(screen.queryByTestId('live-voice-voice')).toBeNull();
    expect(screen.getByTestId('voice-feature-model-tool')).not.toHaveProp('accessibilityValue', {
      text: 'GPT-6 Sol',
    });
    expect(screen.getByTestId('voice-settings-save')).toBeDisabled();
    expect(await voiceSettingsStore.consentAccountEpoch()).not.toBe(pair.credentialEpoch);
    expect([...items.keys()].some((service) => service.includes('model-catalog-display'))).toBe(
      true,
    );
    expect(fetch).toHaveBeenCalledTimes(catalog === 'catalog missing saved tool' ? 2 : 1);
    await newOwner.unmount();
  } finally {
    fetch.mockRestore();
    random.mockRestore();
    db.close();
  }
});

test('commits five feature choices from the visible Save and cold reopens the exact values', async () => {
  const db = openSqliteTestDatabase(':memory:');
  const store = createSettingsConsentStorage(db.database);
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(db.database);
  jest.mocked(settingsConsentRepository).mockResolvedValue(store);
  installSyntheticKeychain();
  installWritableSettingsAuthorities();
  const random = mockSettingsRandom();
  try {
    await voiceSettingsStore.setAccountKey(key);
    await assertFeatureModelRoundTrip(() => featureSettingsRoute(true), {
      readSpeechAndTool: () => readSettingsVoicePairSelection(db.database),
    });
  } finally {
    random.mockRestore();
    db.close();
  }
});
