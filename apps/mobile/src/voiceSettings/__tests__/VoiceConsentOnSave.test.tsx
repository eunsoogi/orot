import { agreeOnDisclosureSheet } from '../../agent/execution/testSupport/consentSheet';
import { chooseSystemOption } from '../../layout/testSupport/systemSelectionTestSupport';
import '../../../test-support/mocks/safeArea';
import '../../../test-support/mocks/liveVoiceRuntime';
import '../testSupport/mockVoiceSettingsStore';
import { openAiCatalogRefreshFixture } from '../testSupport/openAiCatalogRefreshFixture';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import { literatureConsent } from '../../agent/execution/testSupport/tallestConsent';
import { remainingConsents } from '../../agent/execution/remainingConsents';
import { t } from '../../i18n';
import { VoiceSettingsDockFixture } from '../testSupport/VoiceSettingsDockFixture';
import { loadLiveResponsesSettings } from '../liveResponsesSettings';
import { saveReviewedOpenAiVoicePair } from '../saveReviewedOpenAiVoicePair';
import { useVoiceConsentSave } from '../useVoiceConsentSave';
import { voiceSettingsStore } from '../voiceSettingsStore';

jest.mock('../../agent/execution/remainingConsents', () => ({
  remainingConsents: jest.fn(),
}));
jest.mock('../liveResponsesSettings', () => ({
  loadLiveResponsesSettings: jest.fn(),
}));
jest.mock('../useVoiceConsentSave', () => ({ useVoiceConsentSave: jest.fn() }));
jest.mock('../saveReviewedOpenAiVoicePair', () => ({
  saveReviewedOpenAiVoicePair: jest.fn(async () => () => true),
}));

const write = jest.fn(async () => undefined);
const save = () => screen.getByTestId('voice-settings-shared-dock-save');
const sheets = () => screen.queryAllByTestId('inference-disclosure-sheet');
let alert: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  jest.mocked(remainingConsents).mockResolvedValue([]);
  jest.mocked(useVoiceConsentSave).mockReturnValue(write);
  jest
    .mocked(voiceSettingsStore.accountStatus)
    .mockResolvedValue({ connected: true, revision: 1 });
  const list = jest.mocked(voiceSettingsStore.discoverModels);
  openAiCatalogRefreshFixture(voiceSettingsStore, undefined, list);
  list.mockResolvedValue({ revision: 1, ids: ['gpt-live-1.1', 'gpt-6-sol'] });
  jest.mocked(voiceSettingsStore.load).mockResolvedValue({
    mode: 'openai-api',
    model: 'gpt-live-1.1',
    hasApiKey: true,
  });
  // The pair is saved, and both of its consents were withdrawn.
  jest.mocked(loadLiveResponsesSettings).mockResolvedValue({
    kind: 'consent-required',
    backendModel: 'gpt-6-sol',
    credentialEpoch: 'synthetic-owner',
    savedPreferences: { schema: 1, language: 'ko', voice: 'default' },
    current: () => true,
    subscribe: () => () => undefined,
  });
});
afterEach(() => alert.mockRestore());

async function openSavedPair() {
  await render(
    <VoiceSettingsDockFixture
      featureSection={{ active: true, disabled: false, onEngage: jest.fn() }}
    />,
  );
  await waitFor(() =>
    expect(screen.getByTestId('voice-model-refresh')).toBeEnabled(),
  );
  await fireEvent.press(screen.getByTestId('voice-model-refresh'));
  await waitFor(() =>
    expect(screen.getByTestId('voice-feature-model-tool')).toBeEnabled(),
  );
  expect(save()).toBeDisabled();
}

test.each([
  ['voice-feature-model-model', 'GPT-Live-1.1'],
  ['voice-feature-model-tool', 'GPT-6 Sol'],
])(
  'choosing the saved model again in %s saves the pair on one sheet for both consents',
  async (field, label) => {
    await openSavedPair();
    // Until then the section says nothing about a consent and has no button for it.
    expect(screen.queryByText(/동의/)).toBeNull();
    expect(screen.queryByText(/보내는 정보/)).toBeNull();
    await chooseSystemOption(field, label);
    await waitFor(() => expect(save()).toBeEnabled());
    await fireEvent.press(save());
    expect(
      await screen.findByTestId('inference-disclosure-recipient'),
    ).toHaveTextContent('OpenAI Responses (Live), OpenAI Live API');
    expect(sheets()).toHaveLength(1);
    expect(saveReviewedOpenAiVoicePair).not.toHaveBeenCalled();
    await agreeOnDisclosureSheet();
    await waitFor(() =>
      expect(saveReviewedOpenAiVoicePair).toHaveBeenCalledTimes(1),
    );
    await waitFor(() => expect(save()).toBeDisabled());
    expect(sheets()).toHaveLength(0);
  },
);

test('a voice on the device is saved with or without the consents that other models lack', async () => {
  const grant = jest.fn(async () => undefined);
  jest.mocked(remainingConsents).mockResolvedValue([
    {
      section: 'conversation',
      summary: literatureConsent(),
      missing: true,
      grant,
    },
  ]);
  await openSavedPair();
  await chooseSystemOption('voice-feature-model-provider', 'Apple');
  await chooseSystemOption(
    'voice-feature-model-model',
    t('modelSettings.appleVoice'),
  );
  await waitFor(() => expect(save()).toBeEnabled());
  await fireEvent.press(save());
  await screen.findByTestId('inference-disclosure-recipient');
  // Closing the sheet saves nothing.
  await fireEvent(
    screen.getByTestId('inference-disclosure-modal'),
    'requestClose',
  );
  expect(write).not.toHaveBeenCalled();
  await fireEvent.press(save());
  await fireEvent.press(await screen.findByText('동의 없이 저장'));
  await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
  expect(grant).not.toHaveBeenCalled();
  expect(sheets()).toHaveLength(0);
});
