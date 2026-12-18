import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { t } from '../../i18n';
import { openAiCatalogRefreshFixture } from './openAiCatalogRefreshFixture';
import { VoiceSettingsPanel } from '../VoiceSettingsPanel';
import { loadLiveResponsesSettings } from '../liveResponsesSettings';
import { voiceSettingsStore } from '../voiceSettingsStore';
import { saveReviewedOpenAiVoicePair } from '../saveReviewedOpenAiVoicePair';

const model = { backendModel: 'gpt-6-sol' } as const;
const legacyTools = {
  ...model,
  kind: 'consent-required',
} as const;
const grant = { ...model, grantID: 'synthetic-model', generation: 'synthetic' };
const activeTools = { kind: 'active', nativeGrant: grant } as const;
export async function assertVerifiedVoicePairRows(
  mode: 'cached' | 'fresh' | 'consent-required' | 'revoked',
) {
  const [cached, consentRequired] = [
    mode === 'cached' || mode === 'revoked',
    mode === 'consent-required',
  ];
  jest.clearAllMocks();
  openAiCatalogRefreshFixture(
    voiceSettingsStore,
    cached
      ? { revision: 4, ids: ['gpt-live-1.1', 'gpt-6-sol', 'gpt-6-luna'] }
      : undefined,
    jest.mocked(voiceSettingsStore.discoverModels),
  );
  jest.mocked(voiceSettingsStore.load).mockResolvedValue({
    mode: 'openai-api',
    model: 'gpt-live-1.1',
    hasApiKey: true,
  });
  jest.mocked(voiceSettingsStore.accountStatus).mockResolvedValue({
    connected: true,
    revision: 4,
  });
  let current = true;
  // The preview and the tools status both observe the same settings.
  const listeners = new Set<() => void>();
  const invalidate = () => listeners.forEach(notify => notify());
  // An older or turned-off tools grant restores the same saved rows.
  jest.mocked(loadLiveResponsesSettings).mockResolvedValue({
    ...(consentRequired ? legacyTools : activeTools),
    credentialEpoch: 'a'.repeat(64),
    savedPreferences: { schema: 1, language: 'ko', voice: 'noeul' },
    current: () => current,
    subscribe: notify => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
  });
  try {
    const view = await render(<VoiceSettingsPanel />);
    await waitFor(() => {
      const speech = view.getByTestId('voice-model-gpt-live-1.1');
      const backend = view.getByTestId('voice-tool-model-gpt-6-sol');
      expect(speech).toHaveProp(
        'accessibilityState',
        expect.objectContaining({ selected: true, disabled: true }),
      );
      expect(backend).toHaveProp(
        'accessibilityState',
        expect.objectContaining({ selected: true, disabled: true }),
      );
    });
    expect(view.getAllByTestId(/^voice-model-group-/)[0]?.props.testID).toBe(
      'voice-model-group-openai-api',
    );
    expect(view.queryByTestId('voice-current-model')).toBeNull();
    const language = view.getByTestId('live-voice-language');
    expect(language).toBeDisabled();
    expect(language).toHaveProp('accessibilityValue', { text: '한국어' });
    const voice = view.getByTestId('live-voice-voice');
    expect(voice).toBeDisabled();
    expect(voice).toHaveProp('accessibilityValue', { text: '노을 (한국어)' });
    await fireEvent.press(language);
    expect(view.queryByRole('radiogroup')).toBeNull();
    expect(view.getByTestId('voice-settings-save')).toBeDisabled();
    expect(voiceSettingsStore.discoverModels).not.toHaveBeenCalled();
    expect(saveReviewedOpenAiVoicePair).not.toHaveBeenCalled();
    expect(Boolean(view.queryByTestId('voice-tool-model-gpt-6-luna'))).toBe(
      cached,
    );
    jest
      .mocked(voiceSettingsStore.discoverModels)
      .mockRejectedValueOnce(new Error('network'));
    await fireEvent.press(view.getByTestId('voice-model-refresh'));
    await waitFor(() => {
      expect(view.getByTestId('voice-model-refresh')).toBeEnabled();
      expect(view.getByTestId('live-voice-voice')).toHaveProp(
        'accessibilityValue',
        { text: '노을 (한국어)' },
      );
    });
    expect(view.getByTestId('voice-settings-save')).toBeDisabled();
    if (mode === 'revoked') {
      jest.mocked(loadLiveResponsesSettings).mockResolvedValue({
        ...legacyTools,
        credentialEpoch: 'a'.repeat(64),
        savedPreferences: { schema: 1, language: 'ko', voice: 'noeul' },
        current: () => true,
        subscribe: () => () => {},
      });
    }
    await act(async () => {
      current = false;
      invalidate();
    });
    if (mode === 'revoked') {
      expect(await view.findByTestId('live-voice-language')).toBeDisabled();
      expect(view.getByTestId('live-voice-voice')).toHaveProp(
        'accessibilityValue',
        { text: '노을 (한국어)' },
      );
      expect(view.getByTestId('voice-tool-model-gpt-6-sol')).toBeDisabled();
      expect(view.getByTestId('live-tools-review')).toBeDisabled();
      expect(
        view.getByText(t('modelSettings.liveToolsReviewRefreshRequired')),
      ).toBeVisible();
    } else {
      expect(view.queryByTestId('live-voice-language')).toBeNull();
      expect(view.queryByTestId('live-voice-voice')).toBeNull();
    }
    await view.unmount();
  } finally {
    jest.mocked(voiceSettingsStore.loadMenuResponsesCatalogProof).mockReset();
  }
}
