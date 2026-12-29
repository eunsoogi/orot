import { agreeOnDisclosureSheet } from '../../agent/execution/testSupport/consentSheet';
import { chooseSystemOption } from '../../layout/testSupport/systemSelectionTestSupport';
import '../../../test-support/mocks/safeArea';
import '../../../test-support/mocks/liveVoiceRuntime';
import '../testSupport/mockVoiceSettingsStore';
import { openAiCatalogRefreshFixture } from '../testSupport/openAiCatalogRefreshFixture';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { t } from '../../i18n';
import { assertVerifiedVoicePairRows } from '../testSupport/voicePairMountedAssertions';
import { VoiceSettingsPanel } from '../VoiceSettingsPanel';
import { loadLiveResponsesSettings } from '../liveResponsesSettings';
import { createLiveVoicePreferenceStore } from '../liveVoicePreferenceStore';
import { voiceSettingsStore } from '../voiceSettingsStore';
import { saveReviewedOpenAiVoicePair } from '../saveReviewedOpenAiVoicePair';

jest.mock('../liveResponsesSettings', () => ({
  loadLiveResponsesSettings: jest.fn(async () => ({ kind: 'off' })),
}));
jest.mock('../saveReviewedOpenAiVoicePair', () => ({
  saveReviewedOpenAiVoicePair: jest.fn(),
}));

beforeEach(() => {
  openAiCatalogRefreshFixture(
    voiceSettingsStore,
    undefined,
    jest.mocked(voiceSettingsStore.discoverModels),
  );
});

test('whole paired form opens only after explicit refresh; one chosen model cannot save', async () => {
  jest.mocked(voiceSettingsStore.load).mockResolvedValue({
    mode: 'local',
    model: 'apple-system-speech',
    hasApiKey: true,
  });
  jest
    .mocked(voiceSettingsStore.accountStatus)
    .mockResolvedValue({ connected: true, revision: 4 });
  jest.mocked(voiceSettingsStore.discoverModels).mockResolvedValue({
    revision: 4,
    ids: ['gpt-live-1.1', 'gpt-6-luna', 'gpt-6-sol', 'synthetic-unsupported'],
  });
  const loadPreferences = jest.fn(async () => undefined);
  const store = createLiveVoicePreferenceStore({
    currentOwner: async () => 'synthetic-owner',
    read: loadPreferences,
    write: jest.fn(),
  });
  const view = await render(
    <VoiceSettingsPanel
      livePreferences={{ ready: true, store, authorityRevision: 4 }}
    />,
  );
  await view.findByTestId('voice-model-apple-system-speech');
  expect(view.queryByTestId('voice-current-model')).toBeNull();
  expect(view.queryByTestId('openai-voice-pair-form')).toBeNull();
  expect(loadPreferences).not.toHaveBeenCalled();
  expect(voiceSettingsStore.discoverModels).not.toHaveBeenCalled();
  await waitFor(() =>
    expect(view.getByTestId('voice-model-refresh')).not.toBeDisabled(),
  );
  await fireEvent.press(view.getByTestId('voice-model-refresh'));
  await view.findByTestId('openai-voice-pair-form');
  expect(view.getByRole('header', { name: '음성 모델' })).toBeVisible();
  await view.findByTestId('live-voice-language');
  expect(view.getByTestId('live-voice-voice')).toBeVisible();
  expect(view.getByTestId('voice-tool-model-gpt-6-luna')).toBeVisible();
  expect(view.queryByRole('tab')).toBeNull();
  await fireEvent.press(view.getByTestId('voice-tool-model-gpt-6-sol'));
  expect(view.getByTestId('voice-settings-save')).toBeDisabled();
  await fireEvent.press(view.getByTestId('voice-model-apple-system-speech'));
  await fireEvent.press(view.getByTestId('voice-model-gpt-live-1.1'));
  expect(view.getByTestId('voice-settings-save')).toBeDisabled();
  expect(saveReviewedOpenAiVoicePair).not.toHaveBeenCalled();
  await fireEvent.press(view.getByTestId('voice-tool-model-gpt-6-sol'));
  expect(view.getByTestId('voice-settings-save')).not.toBeDisabled();
  expect(view.getAllByTestId('voice-settings-save')).toHaveLength(1);
});

test('cold reopen does not present an interrupted pair as current or auto-activate it', async () => {
  jest.clearAllMocks();
  jest.mocked(voiceSettingsStore.load).mockResolvedValue({
    mode: 'openai-api',
    model: 'gpt-live-1.1',
    hasApiKey: true,
    pairAwaitingActivation: true,
  });
  jest.mocked(voiceSettingsStore.accountStatus).mockResolvedValue({
    connected: true,
    revision: 4,
  });
  jest.mocked(voiceSettingsStore.discoverModels).mockResolvedValue({
    revision: 4,
    ids: ['gpt-live-1.1', 'gpt-6-luna'],
  });
  const view = await render(<VoiceSettingsPanel />);
  await waitFor(() =>
    expect(view.getByTestId('voice-model-refresh')).toBeEnabled(),
  );
  expect(view.queryByText(/음성 모델 설정이 완료되지 않았어요/)).toBeNull();
  expect(view.queryByTestId('voice-current-model')).toBeNull();
  expect(view.queryByTestId('openai-voice-pair-form')).toBeNull();
  expect(voiceSettingsStore.discoverModels).not.toHaveBeenCalled();
  expect(saveReviewedOpenAiVoicePair).not.toHaveBeenCalled();
  expect(view.getByTestId('voice-settings-save')).toBeDisabled();
  await waitFor(() =>
    expect(view.getByTestId('voice-model-refresh')).toBeEnabled(),
  );
  await fireEvent.press(view.getByTestId('voice-model-refresh'));
  await fireEvent.press(await view.findByTestId('voice-tool-model-gpt-6-luna'));
  expect(view.getByTestId('voice-settings-save')).toBeDisabled();
  await fireEvent.press(view.getByTestId('voice-model-gpt-live-1.1'));
  expect(view.getByTestId('voice-settings-save')).toBeEnabled();
  expect(saveReviewedOpenAiVoicePair).not.toHaveBeenCalled();
});

test('cold paired settings evaluate the live receipt at mounted state publication', async () => {
  jest.clearAllMocks();
  let active = true;
  let supplied!: () => void;
  const pending = new Promise<void>(resolve => {
    supplied = resolve;
  });
  const loadVoicePairPresentation = jest.fn(async () => {
    await pending;
    return {
      settings: {
        mode: 'openai-api' as const,
        model: 'gpt-live-1.1',
        hasApiKey: true,
      },
      pairPresentationCurrent: () => active,
    };
  });
  Object.assign(voiceSettingsStore, { loadVoicePairPresentation });
  try {
    const view = await render(<VoiceSettingsPanel />);
    expect(loadVoicePairPresentation).toHaveBeenCalledTimes(1);
    supplied();
    active = false;
    await waitFor(() =>
      expect(view.getByTestId('voice-model-refresh')).toBeEnabled(),
    );
    expect(view.queryByText(/음성 모델 설정이 완료되지 않았어요/)).toBeNull();
    expect(view.queryByTestId('voice-current-model')).toBeNull();
  } finally {
    Reflect.deleteProperty(voiceSettingsStore, 'loadVoicePairPresentation');
  }
});

test.each(['cached', 'fresh', 'consent-required', 'revoked'] as const)(
  'marks both verified saved rows on reopening without a network refresh (%s)',
  assertVerifiedVoicePairRows,
);

test('starting a new paired save removes the earlier success before showing a decline', async () => {
  jest.clearAllMocks();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.mocked(loadLiveResponsesSettings).mockResolvedValue({ kind: 'off' });
  jest.mocked(voiceSettingsStore.load).mockResolvedValue({
    mode: 'local',
    model: 'apple-system-speech',
    hasApiKey: true,
  });
  jest.mocked(voiceSettingsStore.accountStatus).mockResolvedValue({
    connected: true,
    revision: 4,
  });
  jest.mocked(voiceSettingsStore.discoverModels).mockResolvedValue({
    revision: 4,
    ids: ['gpt-live-1.1', 'gpt-6-sol'],
  });
  jest.mocked(saveReviewedOpenAiVoicePair).mockResolvedValue(() => true);
  const store = createLiveVoicePreferenceStore({
    currentOwner: async () => 'synthetic-owner',
    read: async () => undefined,
    write: jest.fn(),
  });
  const view = await render(
    <VoiceSettingsPanel
      livePreferences={{
        ready: true,
        store,
        authorityRevision: 4,
        systemLanguage: 'ko',
      }}
    />,
  );
  await waitFor(() =>
    expect(view.getByTestId('voice-model-refresh')).toBeEnabled(),
  );
  await fireEvent.press(view.getByTestId('voice-model-refresh'));
  await fireEvent.press(await view.findByTestId('voice-model-gpt-live-1.1'));
  await fireEvent.press(view.getByTestId('voice-tool-model-gpt-6-sol'));
  const save = await view.findByTestId('voice-settings-save');
  await fireEvent.press(save);
  for (let step = 0; step < 2; step += 1) await agreeOnDisclosureSheet();
  await waitFor(() =>
    expect(alert).toHaveBeenCalledWith(
      t('modelSettings.liveVoiceModelTab'),
      t('modelSettings.voiceSaved'),
    ),
  );
  expect(view.queryByText(t('modelSettings.voiceSaved'))).toBeNull();
  await chooseSystemOption('live-voice-language', '영어');
  await fireEvent.press(view.getByTestId('voice-settings-save'));
  expect(view.queryByText(t('modelSettings.voiceSaved'))).toBeNull();
  await fireEvent.press(await view.findByTestId('inference-disclosure-cancel'));
  expect(view.getByTestId('voice-pair-review-declined')).toBeVisible();
  expect(view.queryByText(t('modelSettings.voiceSaved'))).toBeNull();
  expect(saveReviewedOpenAiVoicePair).toHaveBeenCalledTimes(1);
  expect(alert).toHaveBeenCalledTimes(1);
  alert.mockRestore();
});
