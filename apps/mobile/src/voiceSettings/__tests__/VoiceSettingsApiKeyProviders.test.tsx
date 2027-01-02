import '../../../test-support/mocks/safeArea';
import '../../../test-support/mocks/liveVoiceRuntime';
import '../testSupport/mockVoiceSettingsStore';
import { render, screen, waitFor } from '@testing-library/react-native';
import { apiKeyProviders } from '../../providers/apiKey/apiKeyProviderRegistry';
import { VoiceSettingsDockFixture } from '../testSupport/VoiceSettingsDockFixture';
import { voiceSettingsStore } from '../voiceSettingsStore';
import { createLiveVoicePreferenceStore } from '../liveVoicePreferenceStore';

const livePreferences = {
  ready: true,
  authorityRevision: 1,
  systemLanguage: 'ko' as const,
  store: createLiveVoicePreferenceStore({
    currentOwner: async () => 'synthetic-owner',
    read: async () => ({
      owner: 'synthetic-owner',
      preferences: { schema: 1, language: 'ko', voice: 'noeul' },
    }),
    write: async () => {},
  }),
};

beforeEach(() => {
  jest.mocked(voiceSettingsStore.load).mockResolvedValue({
    mode: 'openai-api',
    model: 'gpt-live-1.1',
    hasApiKey: true,
  });
  jest.mocked(voiceSettingsStore.accountStatus).mockResolvedValue({
    connected: true,
    revision: 1,
  });
  jest.mocked(voiceSettingsStore.discoverModels).mockResolvedValue({
    revision: 1,
    ids: ['gpt-live-1.1'],
  });
});

test('every registry API-key vendor declares voice unsupported', () => {
  expect(apiKeyProviders.length).toBeGreaterThan(0);
  for (const descriptor of apiKeyProviders) {
    expect(descriptor.unsupportedFeatures).toContain('voice');
  }
});

test('the voice tab shows only the OpenAI account, never a registry API-key vendor', async () => {
  await render(<VoiceSettingsDockFixture livePreferences={livePreferences} />);
  await waitFor(() =>
    expect(screen.getByTestId('voice-openai-catalog-card')).toBeTruthy(),
  );
  for (const descriptor of apiKeyProviders) {
    expect(screen.queryByText(descriptor.displayName)).toBeNull();
    expect(screen.queryByTestId(`${descriptor.id}-account`)).toBeNull();
  }
  for (const product of ['Claude', 'Gemini'])
    expect(screen.queryByText(new RegExp(product))).toBeNull();
});
