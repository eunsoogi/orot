import '../../../test-support/mocks/memoryDatabase';
import '../../../test-support/mocks/safeArea';
import '../../../test-support/mocks/focusedRoute';
import '../../../test-support/mocks/hiddenSymbols';
import {
  featureSettingsRoute,
  installWritableSettingsAuthorities,
  mockSettingsRandom,
} from '../testSupport/settingsFeatureStoreRoute';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { settingsConsentRepository } from '../../storage/settingsConsentRepository';
import { createSettingsConsentStorage } from '../../storage/settingsConsentStorage';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import {
  chooseSystemOption,
  systemChoices,
} from '../../layout/testSupport/systemSelectionTestSupport';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { observeBridge } from '../../providers/apiKey/testSupport/httpStreamBridge';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { resolveSelectedAiProvider } from '../../providers/selection/resolveSelectedAiProvider';
import {
  reviewFeatureModel,
  saveFeatureModel,
} from '../testSupport/featureModelPersistence';
import { openFeatureModelChoices } from '../testSupport/openFeatureModelChoices';

jest.mock(
  'react-native-keychain',
  () =>
    require('../../../test-support/keychainMock').syntheticKeychain().module,
);

const conversationProvider = 'conversation-feature-model-provider';
const conversationModel = 'conversation-feature-model-model';
const responsesLabel = 'OpenAI API (Responses)';
const geminiLabel = 'Google Cloud API (Generate Content)';
const decisionsLabel = 'Google Cloud API (Decisions)';
const syntheticModel = 'custom-openai-synthetic';
const route = () => featureSettingsRoute(true);

test('conversation names API providers without a usable key and classification has only Gemini Decisions', async () => {
  await voiceSettingsStore.setAccountKey('');
  const view = await render(route());
  await waitFor(() => {
    for (const label of [
      responsesLabel,
      geminiLabel,
      'Anthropic API (Messages)',
    ])
      expect(systemChoices(conversationProvider)).toContainEqual(
        expect.objectContaining({ label, disabled: true }),
      );
  });
  expect(
    systemChoices(conversationProvider).map(({ label }) => label),
  ).not.toContain(decisionsLabel);
  for (const feature of ['calendar', 'diet']) {
    const labels = systemChoices(feature + '-feature-model-provider').map(
      ({ label }) => label,
    );
    expect(
      labels.filter(label => label.startsWith('Google Cloud API')),
    ).toEqual([decisionsLabel]);
  }
  await view.unmount();
});

test('the actual Conversation picker refreshes, asks for consent, saves and reopens the public Responses route', async () => {
  const { start } = observeBridge();
  const sqlite = openSqliteTestDatabase(':memory:');
  const repository = createSettingsConsentStorage(sqlite.database);
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(sqlite.database);
  jest.mocked(settingsConsentRepository).mockResolvedValue(repository);
  installWritableSettingsAuthorities();
  const random = mockSettingsRandom();
  const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: true,
    url: 'https://api.openai.com/v1/models',
    json: async () => ({ data: [{ id: syntheticModel }] }),
  } as Response);
  try {
    await providerSelectionStore.clear();
    await voiceSettingsStore.setAccountKey('synthetic-responses-key');
    const view = await render(route());
    await openFeatureModelChoices('conversation', responsesLabel);
    expect(systemChoices(conversationModel)).toEqual([]);
    await fireEvent.press(screen.getByTestId('conversation-responses-refresh'));
    await chooseSystemOption(conversationModel, syntheticModel);
    await saveFeatureModel();
    expect(await providerSelectionStore.loadStrict()).toBeNull();
    await reviewFeatureModel(true);
    await waitFor(async () => {
      expect(await providerSelectionStore.loadStrict()).toEqual({
        providerId: 'openai-api-responses',
        modelId: syntheticModel,
      });
    });
    await view.unmount();
    await render(route());
    await waitFor(() =>
      expect(screen.getByTestId(conversationModel)).toHaveProp(
        'accessibilityValue',
        { text: syntheticModel },
      ),
    );
    const resolved = await resolveSelectedAiProvider(
      {},
      undefined,
      'conversation-text',
    );
    expect(resolved).toMatchObject({
      status: 'ready',
      modelId: syntheticModel,
      recipient: 'OpenAI API',
      provider: {
        id: 'openai-api-responses',
        capabilities: {
          inputTypes: ['text'],
          streaming: true,
          structuredOutput: true,
          toolCalling: true,
        },
      },
    });
    expect(await repository.read('conversation')).toMatchObject({
      identity: {
        providerId: 'openai-api-responses',
        modelId: syntheticModel,
        recipient: 'OpenAI API',
      },
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
  } finally {
    random.mockRestore();
    fetch.mockRestore();
    sqlite.close();
  }
});
