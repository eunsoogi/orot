import { agreeOnDisclosureSheet } from '../../agent/execution/testSupport/consentSheet';
import { chooseSystemOption } from '../../layout/testSupport/systemSelectionTestSupport';
import '../../../test-support/mocks/safeArea';
import '../../../test-support/mocks/liveVoiceRuntime';
import '../testSupport/mockVoiceSettingsStore';
import { openAiCatalogRefreshFixture } from '../testSupport/openAiCatalogRefreshFixture';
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
import { Alert } from 'react-native';
import { t } from '../../i18n';
import { loadLiveResponsesSettings } from '../liveResponsesSettings';
import { useVoiceConsentSave } from '../useVoiceConsentSave';
import { saveReviewedOpenAiVoicePair } from '../saveReviewedOpenAiVoicePair';
jest.mock('../liveResponsesSettings', () => ({
  loadLiveResponsesSettings: jest.fn(async () => ({ kind: 'off' })),
}));
jest.mock('../useVoiceConsentSave', () => ({ useVoiceConsentSave: jest.fn() }));
jest.mock('../saveReviewedOpenAiVoicePair', () => ({
  saveReviewedOpenAiVoicePair: jest.fn(),
}));
const toolSelect = () => screen.getByTestId('voice-feature-model-tool');
const providerSelect = () => screen.getByTestId('voice-feature-model-provider');
const chooseTool = (label: string) =>
  chooseSystemOption('voice-feature-model-tool', label);
const featureSection = { active: true, disabled: false, onEngage: jest.fn() };
beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(voiceSettingsStore.accountStatus)
    .mockResolvedValue({ connected: true, revision: 1 });
  const list = jest.mocked(voiceSettingsStore.discoverModels);
  openAiCatalogRefreshFixture(voiceSettingsStore, undefined, list);
  list.mockResolvedValue({
    revision: 1,
    ids: ['gpt-live-1.1', 'gpt-6-sol', 'gpt-6-luna'],
  });
  const save = jest.fn(async () => undefined);
  jest.mocked(useVoiceConsentSave).mockReturnValue(save);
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
  await fireEvent.press(await screen.findByTestId('voice-model-refresh'));
  await waitFor(() => expect(toolSelect()).toBeEnabled());
  expect(toolSelect()).toHaveProp('accessibilityValue', { text: 'GPT-6 Sol' });
  expect(onFeatureBusy).toHaveBeenLastCalledWith(false, false);
  await chooseTool('GPT-6 Luna');
  expect(onFeatureBusy).toHaveBeenLastCalledWith(true, false);
  expect(model).toHaveProp('accessibilityValue', { text: 'GPT-Live-1.1' });
  // Choosing the saved model again is a choice that can be saved.
  await chooseTool('GPT-6 Sol');
  expect(onFeatureBusy).toHaveBeenLastCalledWith(true, false);
  await chooseSystemOption('live-voice-voice', 'Quartz (호주 영어)');
  expect(onFeatureBusy).toHaveBeenLastCalledWith(true, false);
  expect(model).toHaveProp('accessibilityValue', { text: 'GPT-Live-1.1' });
  expect(voiceSettingsStore.save).not.toHaveBeenCalled();
});
test('the shared Save reports the held local write without mistaking initial loading for a write', async () => {
  jest.mocked(voiceSettingsStore.load).mockResolvedValue({
    mode: 'openai-api',
    model: 'gpt-live-1.1',
    hasApiKey: true,
  });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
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
  await waitFor(() =>
    expect(screen.getByTestId('voice-feature-model-model')).toHaveProp(
      'accessibilityValue',
      { text: 'GPT-Live-1.1' },
    ),
  );
  expect(onFeatureBusy).toHaveBeenLastCalledWith(false, false);
  expect(confirm).toBeDisabled();
  await chooseSystemOption('voice-feature-model-provider', 'Apple');
  await chooseSystemOption(
    'voice-feature-model-model',
    t('modelSettings.appleVoice'),
  );
  await waitFor(() => expect(confirm).toBeEnabled());
  await fireEvent.press(confirm);
  expect(write).toHaveBeenCalledTimes(1);
  expect(onFeatureBusy).toHaveBeenLastCalledWith(true, true);
  expect(confirm).toBeDisabled();
  await act(async () => {
    finish();
  });
  expect(onFeatureBusy).toHaveBeenLastCalledWith(false, false);
  expect(confirm).toBeDisabled();
  expect(alert).toHaveBeenCalledTimes(1);
  await fireEvent.press(confirm);
  expect(write).toHaveBeenCalledTimes(1);
  expect(alert).toHaveBeenCalledTimes(1);
  alert.mockRestore();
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
  await waitFor(() => expect(providerSelect()).toBeEnabled());
  await chooseSystemOption('voice-feature-model-provider', 'OpenAI API');
  await fireEvent.press(await screen.findByTestId('voice-model-refresh'));
  const status = t('modelSettings.networkError');
  expect(await screen.findByText(status)).toBeVisible();
  expect(screen.getAllByText(status)).toHaveLength(1);
  expect(onFeatureBusy).toHaveBeenLastCalledWith(false, false);
  expect(voiceSettingsStore.save).not.toHaveBeenCalled();
  await chooseSystemOption('voice-feature-model-provider', 'Apple');
  expect(screen.queryByText(status)).toBeNull();
});
test('the compact Save reviews, commits and reopens the distinct speech and tool models', async () => {
  jest.mocked(loadLiveResponsesSettings).mockResolvedValue({ kind: 'off' });
  jest.mocked(voiceSettingsStore.load).mockResolvedValue({
    mode: 'local',
    model: 'apple-system-speech',
    hasApiKey: true,
  });
  jest
    .mocked(saveReviewedOpenAiVoicePair)
    .mockImplementation(async ({ pair }) => {
      jest.mocked(voiceSettingsStore.load).mockResolvedValue({
        mode: 'openai-api',
        model: pair.speechModel,
        hasApiKey: true,
      });
      jest.mocked(loadLiveResponsesSettings).mockResolvedValue({
        kind: 'active',
        credentialEpoch: 'synthetic-owner',
        nativeGrant: {
          backendModel: pair.backendModel,
          grantID: 'synthetic-reviewed',
          generation: 'synthetic',
        },
        current: () => true,
        subscribe: () => () => {},
      });
      return () => true;
    });
  const props = { featureSection };
  const view = await render(<VoiceSettingsDockFixture {...props} />);
  await waitFor(() => expect(providerSelect()).toBeEnabled());
  await chooseSystemOption('voice-feature-model-provider', 'OpenAI API');
  await fireEvent.press(await screen.findByTestId('voice-model-refresh'));
  await chooseSystemOption('voice-feature-model-model', 'GPT-Live-1.1');
  const save = screen.getByTestId('voice-settings-shared-dock-save');
  expect(save).toBeDisabled();
  await chooseTool('GPT-6 Luna');
  expect(toolSelect()).toHaveProp('accessibilityValue', { text: 'GPT-6 Luna' });
  expect(saveReviewedOpenAiVoicePair).not.toHaveBeenCalled();
  expect(screen.queryByTestId('voice-settings-save')).toBeNull();
  await fireEvent.press(save);
  expect(saveReviewedOpenAiVoicePair).not.toHaveBeenCalled();
  await agreeOnDisclosureSheet();
  await waitFor(() =>
    expect(saveReviewedOpenAiVoicePair).toHaveBeenCalledTimes(1),
  );
  expect(saveReviewedOpenAiVoicePair).toHaveBeenCalledWith(
    expect.objectContaining({
      pair: {
        speechModel: 'gpt-live-1.1',
        backendModel: 'gpt-6-luna',
        accountRevision: 1,
      },
    }),
  );
  await view.unmount();
  await render(<VoiceSettingsDockFixture {...props} />);
  await waitFor(() =>
    expect(toolSelect()).toHaveProp('accessibilityValue', {
      text: 'GPT-6 Luna',
    }),
  );
  const speech = screen.getByTestId('voice-feature-model-model');
  expect(speech).toHaveProp('accessibilityValue', { text: 'GPT-Live-1.1' });
  expect(toolSelect()).toBeDisabled();
});
