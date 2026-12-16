import '../../../test-support/mocks/safeArea';
import '../../../test-support/mocks/liveVoiceRuntime';
import '../testSupport/mockVoiceSettingsStore';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { VoiceSettingsDockFixture } from '../testSupport/VoiceSettingsDockFixture';
import { voiceSettingsStore } from '../voiceSettingsStore';
import { createLiveVoicePreferenceStore } from '../liveVoicePreferenceStore';
import { t } from '../../i18n';
import { loadLiveResponsesSettings } from '../liveResponsesSettings';
import { useVoiceConsentSave } from '../useVoiceConsentSave';

jest.mock('../liveResponsesSettings', () => ({
  loadLiveResponsesSettings: jest.fn(async () => ({ kind: 'off' })),
}));
jest.mock('../useVoiceConsentSave', () => ({ useVoiceConsentSave: jest.fn() }));

const featureSection = { active: true, disabled: false, onEngage: jest.fn() };

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(voiceSettingsStore.accountStatus)
    .mockResolvedValue({ connected: true, revision: 1 });
  jest.mocked(voiceSettingsStore.discoverModels).mockResolvedValue({
    revision: 1,
    ids: ['gpt-live-1.1', 'gpt-6-sol', 'gpt-6-luna'],
  });
  jest
    .mocked(useVoiceConsentSave)
    .mockReturnValue(jest.fn(async () => undefined));
});

test('exact reopened speech unchanged does not hide backend-only or preference-only drafts from the route', async () => {
  jest.mocked(voiceSettingsStore.load).mockResolvedValue({
    mode: 'openai-api',
    model: 'gpt-live-1.1',
    hasApiKey: true,
  });
  jest.mocked(loadLiveResponsesSettings).mockResolvedValue({
    kind: 'active',
    credentialEpoch: 'synthetic-owner',
    nativeGrant: {
      backendModel: 'gpt-6-sol',
      grantID: 'synthetic',
      generation: 'synthetic',
    },
    savedPreferences: { schema: 1, language: 'en', voice: 'default' },
    current: () => true,
    subscribe: () => () => {},
  });
  const onFeatureBusy = jest.fn();
  await render(
    <VoiceSettingsDockFixture
      featureSection={featureSection}
      onFeatureBusy={onFeatureBusy}
      livePreferences={{
        ready: true,
        authorityRevision: 1,
        systemLanguage: 'en',
        store: createLiveVoicePreferenceStore({
          currentOwner: async () => 'synthetic-owner',
          read: async () => ({
            owner: 'synthetic-owner',
            preferences: { schema: 1, language: 'en', voice: 'default' },
          }),
          write: jest.fn(),
        }),
      }}
    />,
  );
  const model = await screen.findByTestId('voice-feature-model-model');
  await waitFor(() =>
    expect(model).toHaveProp('accessibilityValue', { text: 'GPT-Live-1.1' }),
  );
  await fireEvent.press(model);
  await fireEvent.press(await screen.findByTestId('voice-model-refresh'));
  await waitFor(() =>
    expect(screen.getByTestId('voice-tool-model-gpt-6-sol')).toHaveProp(
      'accessibilityState',
      expect.objectContaining({ selected: true }),
    ),
  );
  expect(onFeatureBusy).toHaveBeenLastCalledWith(false, false);

  await fireEvent.press(screen.getByTestId('voice-tool-model-gpt-6-luna'));
  expect(onFeatureBusy).toHaveBeenLastCalledWith(true, false);
  expect(model).toHaveProp('accessibilityValue', { text: 'GPT-Live-1.1' });
  await fireEvent.press(screen.getByTestId('voice-tool-model-gpt-6-sol'));
  expect(onFeatureBusy).toHaveBeenLastCalledWith(false, false);

  await fireEvent.press(await screen.findByRole('button', { name: '목소리' }));
  await fireEvent.press(
    screen.getByRole('radio', { name: 'Quartz (호주 영어)' }),
  );
  expect(onFeatureBusy).toHaveBeenLastCalledWith(true, false);
  expect(model).toHaveProp('accessibilityValue', { text: 'GPT-Live-1.1' });
  expect(voiceSettingsStore.save).not.toHaveBeenCalled();
});

test('the shared Save reports the held local write without mistaking initial loading for a write', async () => {
  jest.mocked(voiceSettingsStore.load).mockResolvedValue({
    mode: 'local',
    model: 'apple-system-speech',
    hasApiKey: true,
  });
  let finish = () => {};
  const write = jest.fn(
    () =>
      new Promise<void>(resolve => {
        finish = resolve;
      }),
  );
  jest.mocked(useVoiceConsentSave).mockReturnValue(write);
  const onFeatureBusy = jest.fn();
  await render(
    <VoiceSettingsDockFixture
      featureSection={featureSection}
      onFeatureBusy={onFeatureBusy}
    />,
  );
  const confirm = await screen.findByTestId('voice-settings-shared-dock-save');
  await waitFor(() => expect(confirm).toBeEnabled());
  expect(onFeatureBusy).toHaveBeenLastCalledWith(false, false);
  await fireEvent.press(confirm);
  expect(write).toHaveBeenCalledTimes(1);
  expect(onFeatureBusy).toHaveBeenLastCalledWith(false, true);
  expect(confirm).toBeDisabled();
  await act(async () => {
    finish();
  });
  expect(onFeatureBusy).toHaveBeenLastCalledWith(false, false);
  expect(confirm).toBeEnabled();
});

test('the compact OpenAI catalog shows its real failure without changing the active local model', async () => {
  jest.mocked(voiceSettingsStore.load).mockResolvedValue({
    mode: 'local',
    model: 'apple-system-speech',
    hasApiKey: true,
  });
  jest
    .mocked(voiceSettingsStore.discoverModels)
    .mockRejectedValueOnce(new Error('network'));
  const onFeatureBusy = jest.fn();
  await render(
    <VoiceSettingsDockFixture
      featureSection={featureSection}
      onFeatureBusy={onFeatureBusy}
    />,
  );
  const provider = await screen.findByTestId('voice-feature-model-provider');
  await waitFor(() => expect(provider).toBeEnabled());
  await fireEvent.press(provider);
  await fireEvent.press(
    await screen.findByRole('radio', { name: 'OpenAI API' }),
  );
  await fireEvent.press(screen.getByTestId('voice-feature-model-model'));
  await fireEvent.press(await screen.findByTestId('voice-model-refresh'));
  const status = t('modelSettings.networkError');
  expect(await screen.findByText(status)).toBeVisible();
  expect(screen.getAllByText(status)).toHaveLength(1);
  expect(onFeatureBusy).toHaveBeenLastCalledWith(false, false);
  expect(voiceSettingsStore.save).not.toHaveBeenCalled();
  await fireEvent.press(provider);
  await fireEvent.press(await screen.findByRole('radio', { name: 'Apple' }));
  expect(screen.queryByText(status)).toBeNull();
});
