import '../../../test-support/mocks/deviceKeychain';
import '../../../test-support/mocks/focusedRoute';
import '../../../test-support/mocks/safeArea';
import '../../../test-support/mocks/memoryDatabase';
import '../../../test-support/mocks/liveVoiceRuntime';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import {
  chooseSystemOption,
  systemChoices,
} from '../../layout/testSupport/systemSelectionTestSupport';
import { setGenericPassword } from '../../storage/deviceKeychain';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  featureSettingsRoute,
  mockSettingsRandom,
} from '../testSupport/settingsFeatureStoreRoute';
import {
  installSyntheticKeychain,
  publishSavedPair,
} from '../testSupport/settingsVoiceReopenFixture';
import { settingsConsentRepository } from '../../storage/settingsConsentRepository';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { createSettingsConsentStorage } from '../../storage/settingsConsentStorage';
import { readSettingsVoicePairSelection } from '../../storage/settingsVoicePairSelection';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import type { Preferences } from '../../voiceSettings/liveVoicePreferences';
import { openFeatureModelChoices } from '../testSupport/openFeatureModelChoices';

const service = 'synthetic-settings-voice';
const voice = 'live-voice-voice';
const language = 'live-voice-language';
const save = 'voice-settings-save';

test.each([
  [
    'matching catalogue group',
    { schema: 1, language: 'ko', voice: 'noeul' },
    '한국어',
    '노을 (한국어)',
  ],
  [
    'legacy language filter differs from selected voice',
    { schema: 1, language: 'en', voice: 'noeul' },
    '영어',
    '노을 (한국어)',
  ],
] as const)(
  'current committed Voice pair: %s',
  async (_name, preferences, languageLabel, voiceLabel) => {
    const db = openSqliteTestDatabase(':memory:');
    const grants = createSettingsConsentStorage(db.database);
    jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(db.database);
    jest.mocked(settingsConsentRepository).mockResolvedValue(grants);
    const keychain = installSyntheticKeychain();
    const random = mockSettingsRandom();
    const fetch = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('unexpected request'));
    try {
      const active = await publishSavedPair(grants, 'gpt-6-luna');
      const raw = keychain.get(service);
      if (!raw) throw new Error('Missing exact synthetic protected pair');
      const settings = JSON.parse(raw.password) as {
        pairCandidates: { pair: typeof active; preferences: Preferences }[];
      };
      // Seed earlier accepted settings through the fake device owner only;
      // the current preferences writer rejects new out-of-group voice picks.
      settings.pairCandidates[0]!.preferences = preferences;
      keychain.set(service, { ...raw, password: JSON.stringify(settings) });
      expect(await voiceSettingsStore.loadCommittedVoicePair()).toEqual({
        pair: active,
        preferences,
      });
      const before = await readSettingsVoicePairSelection(db.database);
      const writes = jest.mocked(setGenericPassword).mock.calls.length;

      const open = async () => {
        const view = await render(featureSettingsRoute());
        await openFeatureModelChoices('voice', 'OpenAI API');
        await waitFor(() => expect(screen.getByTestId(language)).toBeEnabled());
        return view;
      };
      const assertUnchanged = () => {
        expect(screen.getByTestId(language)).toHaveProp('accessibilityValue', {
          text: languageLabel,
        });
        expect(screen.getByTestId(voice)).toHaveProp('accessibilityValue', {
          text: voiceLabel,
        });
        expect(screen.getByTestId(save)).toBeDisabled();
      };
      const view = await open();
      expect(screen.getByTestId('voice-feature-model-model')).toHaveProp(
        'accessibilityValue',
        { text: 'GPT-Live-1.1' },
      );
      expect(screen.getByTestId('voice-feature-model-tool')).toHaveProp(
        'accessibilityValue',
        { text: 'GPT-6 Luna' },
      );
      assertUnchanged();
      const oldChoices = systemChoices(voice);
      const exact = oldChoices.find(choice => choice.id === 'noeul');
      if (preferences.language === 'ko') expect(exact?.checked).toBe(true);
      else expect(exact).toBeUndefined();
      const staleId = preferences.language === 'ko' ? 'noeul' : 'quartz';
      expect(oldChoices.some(choice => choice.id === staleId)).toBe(true);

      // Reselecting the already committed language is a no-op.
      await chooseSystemOption(language, languageLabel);
      assertUnchanged();
      await chooseSystemOption(language, '일본어');
      expect(screen.getByTestId(voice)).toHaveProp('accessibilityValue', {
        text: '선택',
      });
      expect(systemChoices(voice).some(choice => choice.id === 'harema')).toBe(
        true,
      );
      expect(systemChoices(voice).some(choice => choice.id === staleId)).toBe(
        false,
      );
      await fireEvent(screen.getByTestId(voice), 'menuChoice', {
        nativeEvent: { id: staleId },
      });
      expect(screen.getByTestId(voice)).toHaveProp('accessibilityValue', {
        text: '선택',
      });
      expect(screen.getByTestId(save)).toBeDisabled();
      expect(await voiceSettingsStore.loadCommittedVoicePair()).toEqual({
        pair: active,
        preferences,
      });
      expect(await readSettingsVoicePairSelection(db.database)).toEqual(before);
      expect(jest.mocked(setGenericPassword).mock.calls).toHaveLength(writes);

      await view.unmount();
      const reopened = await open();
      assertUnchanged();
      await act(() =>
        voiceSettingsStore.setAccountKey('synthetic-rotated-account'),
      );
      await waitFor(() => {
        expect(screen.getByTestId(language)).toBeDisabled();
        expect(screen.getByTestId(voice)).toBeDisabled();
      });
      expect(systemChoices(voice)).toEqual([]);
      await expect(voiceSettingsStore.loadCommittedVoicePair()).rejects.toThrow(
        'Voice pair owner is unavailable',
      );
      expect(fetch).not.toHaveBeenCalled();
      await reopened.unmount();
    } finally {
      random.mockRestore();
      fetch.mockRestore();
      db.close();
    }
  },
);
