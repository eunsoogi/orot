import { chooseSystemOption } from '../../layout/testSupport/systemSelectionTestSupport';
import '../../../test-support/mocks/safeArea';
import '../../../test-support/mocks/liveVoiceRuntime';
import '../testSupport/mockVoiceSettingsStore';
import { openAiCatalogRefreshFixture } from '../testSupport/openAiCatalogRefreshFixture';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { VoiceSettingsPanel } from '../VoiceSettingsPanel';
import { loadLiveResponsesSettings } from '../liveResponsesSettings';
import { voiceSettingsStore } from '../voiceSettingsStore';
import { saveReviewedOpenAiVoicePair } from '../saveReviewedOpenAiVoicePair';

jest.mock('../liveResponsesSettings', () => ({
  loadLiveResponsesSettings: jest.fn(async () => ({ kind: 'off' })),
}));
jest.mock('../saveReviewedOpenAiVoicePair', () => ({
  saveReviewedOpenAiVoicePair: jest.fn(),
}));

const refreshSharedCatalog = voiceSettingsStore.refreshMenuResponsesCatalog;

test('uses the already displayed legacy voice when a fresh reviewed tool is explicitly selected', async () => {
  jest.clearAllMocks();
  jest.mocked(loadLiveResponsesSettings).mockResolvedValue({ kind: 'off' });
  jest.mocked(voiceSettingsStore.load).mockResolvedValue({
    mode: 'openai-api',
    model: 'gpt-live-1.1',
    hasApiKey: true,
  });
  jest.mocked(voiceSettingsStore.accountStatus).mockResolvedValue({
    connected: true,
    revision: 4,
  });
  openAiCatalogRefreshFixture(voiceSettingsStore).mockResolvedValue({
    revision: 4,
    ids: ['gpt-live-1.1', 'gpt-6-sol'],
  });
  const view = await render(
    <VoiceSettingsPanel
      featureSection={{ active: true, disabled: false, onEngage: jest.fn() }}
    />,
  );
  await waitFor(() =>
    expect(view.getByTestId('voice-model-refresh')).toBeEnabled(),
  );
  expect(refreshSharedCatalog).not.toHaveBeenCalled();
  await fireEvent.press(view.getByTestId('voice-model-refresh'));
  expect(await view.findByTestId('voice-feature-model-model')).toHaveProp(
    'accessibilityValue',
    { text: 'GPT-Live-1.1' },
  );
  await chooseSystemOption('voice-feature-model-tool', 'GPT-6 Sol');
  expect(view.getByTestId('voice-feature-model-tool')).toHaveProp(
    'accessibilityValue',
    { text: 'GPT-6 Sol' },
  );
  expect(refreshSharedCatalog).toHaveBeenCalledTimes(1);
  expect(voiceSettingsStore.discoverModels).not.toHaveBeenCalled();
  expect(view.getByTestId('voice-settings-save')).toBeEnabled();
  await fireEvent.press(view.getByTestId('voice-settings-save'));
  expect(await view.findByTestId('inference-disclosure-allow')).toBeVisible();
  expect(saveReviewedOpenAiVoicePair).not.toHaveBeenCalled();
});

test('cold visible Feature Models displays the verified stored tool without engaging Voice', async () => {
  jest.clearAllMocks();
  jest.mocked(voiceSettingsStore.load).mockResolvedValue({
    mode: 'openai-api',
    model: 'gpt-live-1.1',
    hasApiKey: true,
  });
  jest.mocked(voiceSettingsStore.accountStatus).mockResolvedValue({
    connected: true,
    revision: 4,
  });
  jest.mocked(loadLiveResponsesSettings).mockResolvedValue({
    kind: 'active',
    credentialEpoch: 'a'.repeat(64),
    nativeGrant: {
      backendModel: 'gpt-6-sol',
      grantID: 'synthetic',
      generation: 'synthetic',
    },
    current: () => true,
    subscribe: () => () => {},
  });
  const view = await render(
    <VoiceSettingsPanel
      active={false}
      featureSection={{
        active: false,
        disabled: false,
        onEngage: jest.fn(),
      }}
    />,
  );
  await waitFor(() =>
    expect(view.getByTestId('voice-feature-model-tool')).toHaveProp(
      'accessibilityValue',
      { text: 'GPT-6 Sol' },
    ),
  );
  expect(view.getByTestId('voice-feature-model-tool')).toBeDisabled();
  expect(view.queryByTestId('voice-settings-save')).toBeNull();
  expect(voiceSettingsStore.discoverModels).not.toHaveBeenCalled();
  expect(refreshSharedCatalog).not.toHaveBeenCalled();
  expect(voiceSettingsStore.save).not.toHaveBeenCalled();
});
