import '../../../test-support/mocks/deviceKeychain';
import '../../../test-support/mocks/focusedRoute';
import '../../../test-support/mocks/safeArea';
import '../../../test-support/mocks/memoryDatabase';
import '../../../test-support/mocks/liveVoiceRuntime';
import { render, screen, waitFor } from '@testing-library/react-native';
import { chooseSystemOption } from '../../layout/testSupport/systemSelectionTestSupport';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  featureSettingsRoute,
  installWritableSettingsAuthorities,
  mockSettingsRandom,
} from '../testSupport/settingsFeatureStoreRoute';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { settingsConsentRepository } from '../../storage/settingsConsentRepository';
import { createSettingsConsentStorage } from '../../storage/settingsConsentStorage';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import {
  chooseVoicePair,
  FeatureModelPersistenceHarness,
  mockFeatureVoiceCatalog,
  reviewFeatureModel,
  saveFeatureModel,
} from '../testSupport/featureModelPersistence';
import {
  installSyntheticKeychain,
  key,
} from '../testSupport/settingsVoiceReopenFixture';
import { openFeatureModelChoices } from '../testSupport/openFeatureModelChoices';

test('a reviewed voice pair saves a new voice and preserves it on a later save without a voice change', async () => {
  const db = openSqliteTestDatabase(':memory:');
  const grants = createSettingsConsentStorage(db.database);
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(db.database);
  jest.mocked(settingsConsentRepository).mockResolvedValue(grants);
  installSyntheticKeychain();
  installWritableSettingsAuthorities();
  const random = mockSettingsRandom();
  const catalog = mockFeatureVoiceCatalog();
  const mount = () =>
    render(
      <FeatureModelPersistenceHarness>
        {featureSettingsRoute(true)}
      </FeatureModelPersistenceHarness>,
    );
  const read = () => voiceSettingsStore.loadCommittedVoicePair();
  const save = async () => {
    await saveFeatureModel(true);
    await reviewFeatureModel(true);
  };
  const chooseVoice = async (language: string, voice: string) => {
    await chooseSystemOption('live-voice-language', language);
    await chooseSystemOption('live-voice-voice', voice);
  };
  const oldPreferences = { schema: 1, language: 'ko', voice: 'noeul' };
  const newPreferences = { schema: 1, language: 'en', voice: 'quartz' };
  let view: Awaited<ReturnType<typeof mount>> | undefined;
  try {
    await voiceSettingsStore.setAccountKey(key);
    view = await mount();
    await chooseVoicePair('GPT-6 Sol');
    await chooseVoice('한국어', '노을 (한국어)');
    await save();
    await waitFor(async () =>
      expect(await read()).toMatchObject({
        pair: { backendModel: 'gpt-6-sol' },
        preferences: oldPreferences,
      }),
    );

    await view.unmount();
    view = await mount();
    // Change the reviewed backend too, so this Save reaches the actual pair
    // commit rather than the already-reviewed preference-only writer.
    await chooseVoicePair('GPT-6 Luna', false);
    await chooseVoice('영어', 'Quartz (호주 영어)');
    expect((await read())?.preferences).toEqual(oldPreferences);
    await save();
    await waitFor(async () =>
      expect(await read()).toMatchObject({
        pair: { backendModel: 'gpt-6-luna' },
        preferences: newPreferences,
      }),
    );

    await view.unmount();
    view = await mount();
    await openFeatureModelChoices('voice', 'OpenAI API');
    await waitFor(() =>
      expect(screen.getByTestId('live-voice-voice')).toHaveProp(
        'accessibilityValue',
        {
          text: 'Quartz (호주 영어)',
        },
      ),
    );
    await chooseVoicePair('GPT-6 Sol', false);
    await save();
    await waitFor(async () =>
      expect(await read()).toMatchObject({
        pair: { backendModel: 'gpt-6-sol' },
        preferences: newPreferences,
      }),
    );

    await view.unmount();
    view = await mount();
    await openFeatureModelChoices('voice', 'OpenAI API');
    await waitFor(() =>
      expect(screen.getByTestId('live-voice-voice')).toHaveProp(
        'accessibilityValue',
        {
          text: 'Quartz (호주 영어)',
        },
      ),
    );
  } finally {
    await view?.unmount();
    catalog.restore();
    random.mockRestore();
    db.close();
  }
});
