import '../../../test-support/mocks/safeArea';
import '../../../test-support/mocks/liveVoiceRuntime';
import '../testSupport/mockVoiceSettingsStore';
import { openAiCatalogRefreshFixture } from '../testSupport/openAiCatalogRefreshFixture';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { Alert, StyleSheet } from 'react-native';
import {
  providerCatalogContentInset,
  providerSettingsStyles,
} from '../../layout/providerSettingsPresentation';
import { t } from '../../i18n';
import { VoiceSettingsPanel } from '../VoiceSettingsPanel';
import { VoiceSettingsDockFixture } from '../testSupport/VoiceSettingsDockFixture';
import { voiceSettingsStore } from '../voiceSettingsStore';
import { createLiveVoicePreferenceStore } from '../liveVoicePreferenceStore';
import { saveReviewedOpenAiVoicePair } from '../saveReviewedOpenAiVoicePair';

jest.mock('../saveReviewedOpenAiVoicePair', () => ({
  saveReviewedOpenAiVoicePair: jest.fn(async () => () => true),
}));

const refreshSharedCatalog = voiceSettingsStore.refreshMenuResponsesCatalog;
const write = jest.fn(async () => {});
function voicePreferences() {
  return {
    ready: true,
    authorityRevision: 1,
    systemLanguage: 'ko' as const,
    store: createLiveVoicePreferenceStore({
      currentOwner: async () => 'synthetic-owner',
      read: async () => ({
        owner: 'synthetic-owner',
        preferences: { schema: 1, language: 'ko', voice: 'noeul' },
      }),
      write,
    }),
  };
}
beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(voiceSettingsStore.load).mockResolvedValue({
    mode: 'openai-api',
    model: 'gpt-live-1.1',
    hasApiKey: true,
  });
  jest.mocked(voiceSettingsStore.accountStatus).mockResolvedValue({
    connected: true,
    revision: 1,
  });
  openAiCatalogRefreshFixture(voiceSettingsStore).mockResolvedValue({
    revision: 1,
    ids: ['gpt-live-1.1', 'gpt-6-luna', 'gpt-6-sol', 'gpt-unrelated'],
  });
});

test('shared dock never persists half a pair across decline; a complete fresh pair commits once', async () => {
  await render(
    <VoiceSettingsDockFixture livePreferences={voicePreferences()} />,
  );
  const refresh = () => screen.getByTestId('voice-model-refresh');
  const save = () => screen.getByTestId('voice-settings-shared-dock-save');
  await waitFor(() => expect(refresh()).toBeEnabled());
  const apple = within(screen.getByTestId('voice-model-group-local'));
  expect(apple.getByTestId('voice-model-apple-system-speech')).toBeTruthy();
  expect(screen.queryByRole('tab')).toBeNull();
  expect(screen.queryByTestId('openai-voice-pair-form')).toBeNull();
  expect(voiceSettingsStore.discoverModels).not.toHaveBeenCalled();
  expect(refreshSharedCatalog).not.toHaveBeenCalled();
  expect(save()).toBeDisabled();
  await fireEvent.press(refresh());
  const speech = await screen.findByTestId('voice-model-gpt-live-1.1');
  expect(refreshSharedCatalog).toHaveBeenCalledTimes(1);
  expect(voiceSettingsStore.discoverModels).not.toHaveBeenCalled();
  await fireEvent.press(speech);
  expect(save()).toBeDisabled();
  await fireEvent.press(screen.getByTestId('voice-tool-model-gpt-6-sol'));
  expect(save()).toBeEnabled();
  expect(screen.queryByTestId('voice-settings-save')).toBeNull();
  expect(screen.queryByTestId('live-responses-enable')).toBeNull();
  expect(screen.queryByTestId('live-responses-disable')).toBeNull();
  expect(screen.queryByText('gpt-unrelated')).toBeNull();
  expect(screen.getByTestId('live-voice-language')).toBeVisible();
  expect(screen.getByTestId('live-voice-voice')).toBeVisible();
  await fireEvent.press(save());
  expect(
    await screen.findByTestId('inference-disclosure-recipient'),
  ).toHaveTextContent(/OpenAI Live/);
  await fireEvent.press(screen.getByTestId('inference-disclosure-allow'));
  await waitFor(() =>
    expect(
      screen.getByTestId('inference-disclosure-recipient'),
    ).toHaveTextContent(/OpenAI Responses/),
  );
  expect(saveReviewedOpenAiVoicePair).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('inference-disclosure-cancel'));
  expect(voiceSettingsStore.save).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
  expect(saveReviewedOpenAiVoicePair).not.toHaveBeenCalled();
  await waitFor(() => expect(save()).toBeEnabled());
  await fireEvent.press(save());
  await fireEvent.press(
    await screen.findByTestId('inference-disclosure-allow'),
  );
  await waitFor(() =>
    expect(
      screen.getByTestId('inference-disclosure-recipient'),
    ).toHaveTextContent(/OpenAI Responses/),
  );
  await fireEvent.press(screen.getByTestId('inference-disclosure-allow'));
  await waitFor(() =>
    expect(saveReviewedOpenAiVoicePair).toHaveBeenCalledTimes(1),
  );
  expect(saveReviewedOpenAiVoicePair).toHaveBeenCalledWith(
    expect.objectContaining({
      pair: {
        speechModel: 'gpt-live-1.1',
        backendModel: 'gpt-6-sol',
        accountRevision: 1,
      },
    }),
  );
  expect(voiceSettingsStore.save).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
});

it('marks each draft and saved state using the model rows, not a separate card', async () => {
  jest.mocked(voiceSettingsStore.load).mockResolvedValue({
    mode: 'local',
    model: 'apple-system-speech',
    hasApiKey: true,
  });
  const view = await render(<VoiceSettingsPanel />);
  const local = await view.findByTestId('voice-model-apple-system-speech');
  const selected = (id: string) =>
    view.getByTestId(id).props.accessibilityState.selected;
  expect(selected('voice-model-apple-system-speech')).toBe(true);
  expect(view.queryByTestId('voice-current-model')).toBeNull();
  expect(voiceSettingsStore.discoverModels).not.toHaveBeenCalled();
  const refresh = view.getByTestId('voice-model-refresh');
  expect(refresh.props.accessibilityState).toMatchObject({
    disabled: false,
    busy: false,
  });
  await fireEvent.press(refresh);
  const api = await view.findByTestId('voice-model-gpt-live-1.1');
  await fireEvent.press(api);
  expect(selected('voice-model-gpt-live-1.1')).toBe(true);
  await fireEvent.press(local);
  expect(selected('voice-model-apple-system-speech')).toBe(true);
  expect(voiceSettingsStore.save).not.toHaveBeenCalled();
  await fireEvent.press(api);
  await fireEvent.press(view.getByTestId('voice-tool-model-gpt-6-luna'));
  await fireEvent.press(view.getByTestId('voice-settings-save'));
  await fireEvent.press(await view.findByTestId('inference-disclosure-allow'));
  await waitFor(() =>
    expect(
      view.getByTestId('inference-disclosure-recipient'),
    ).toHaveTextContent(/OpenAI Responses/),
  );
  await fireEvent.press(view.getByTestId('inference-disclosure-allow'));
  await waitFor(() =>
    expect(view.getAllByTestId(/^voice-model-group-/)[0]?.props.testID).toBe(
      'voice-model-group-openai-api',
    ),
  );
});

test('an exact commit receipt that expires before Save continuation does not mark the pair active', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  try {
    jest.mocked(saveReviewedOpenAiVoicePair).mockResolvedValueOnce(() => false);
    await render(
      <VoiceSettingsDockFixture livePreferences={voicePreferences()} />,
    );
    const refresh = () => screen.getByTestId('voice-model-refresh');
    await waitFor(() => expect(refresh()).toBeEnabled());
    await fireEvent.press(refresh());
    await fireEvent.press(
      await screen.findByTestId('voice-model-gpt-live-1.1'),
    );
    await fireEvent.press(screen.getByTestId('voice-tool-model-gpt-6-sol'));
    await fireEvent.press(
      screen.getByTestId('voice-settings-shared-dock-save'),
    );
    await fireEvent.press(
      await screen.findByTestId('inference-disclosure-allow'),
    );
    await waitFor(() =>
      expect(
        screen.getByTestId('inference-disclosure-recipient'),
      ).toHaveTextContent(/OpenAI Responses/),
    );
    await fireEvent.press(screen.getByTestId('inference-disclosure-allow'));
    expect(
      await screen.findByText(t('modelSettings.voiceSaveFailed')),
    ).toBeVisible();
    expect(screen.queryByText(/음성 모델 설정이 완료되지 않았어요/)).toBeNull();
    expect(screen.queryByTestId('voice-current-model')).toBeNull();
    expect(saveReviewedOpenAiVoicePair).toHaveBeenCalledTimes(1);
    expect(voiceSettingsStore.save).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
  } finally {
    alert.mockRestore();
  }
});

test('the OpenAI catalog card contains all refreshed voice controls', async () => {
  await render(
    <VoiceSettingsDockFixture livePreferences={voicePreferences()} />,
  );
  const card = screen.getByTestId('voice-openai-catalog-card');
  const inside = within(card);
  expect(StyleSheet.flatten(card.props.style)).toEqual(
    StyleSheet.flatten(providerSettingsStyles.catalogAccount),
  );
  expect(inside.getByTestId('voice-account-details')).toBeVisible();
  const refresh = inside.getByTestId('voice-model-refresh');
  expect(inside.queryByTestId('openai-voice-pair-form')).toBeNull();
  expect(inside.queryByText(t('modelSettings.modelListNotice'))).toBeNull();
  expect(voiceSettingsStore.discoverModels).not.toHaveBeenCalled();
  expect(refreshSharedCatalog).not.toHaveBeenCalled();
  await waitFor(() => expect(refresh).toBeEnabled());
  await fireEvent.press(refresh);
  expect(await inside.findByTestId('voice-model-gpt-live-1.1')).toBeVisible();
  expect(await inside.findByTestId('live-voice-language')).toBeVisible();
  expect(inside.getByTestId('live-voice-voice')).toBeVisible();
  const tool = inside.getByTestId('voice-tool-model-gpt-6-sol');
  const luna = inside.getByTestId('voice-tool-model-gpt-6-luna');
  expect(within(tool).getByText('GPT-6 Sol')).toBeVisible();
  expect(within(tool).getByText('gpt-6-sol')).toBeVisible();
  expect(within(luna).getByText('GPT-6 Luna')).toBeVisible();
  expect(within(luna).getByText('gpt-6-luna')).toBeVisible();
  expect(inside.queryByText('gpt-unrelated')).toBeNull();
  const footer = inside.getByText(t('modelSettings.modelListNotice'));
  expect(footer).toBeVisible();
  expect(footer.props.accessibilityRole).toBe('status');
  expect(footer.props.numberOfLines).toBeUndefined();
  expect(StyleSheet.flatten(footer.props.style)).toMatchObject({
    paddingHorizontal: providerCatalogContentInset,
    paddingTop: 4,
    paddingBottom: providerCatalogContentInset,
  });
});
