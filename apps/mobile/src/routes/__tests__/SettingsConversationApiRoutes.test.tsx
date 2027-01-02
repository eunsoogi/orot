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
  act,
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
  '../../storage/deviceKeychain',
  () =>
    require('../../../test-support/keychainMock').syntheticKeychain().module,
);

const conversationProvider = 'conversation-feature-model-provider';
const conversationModel = 'conversation-feature-model-model';
const responsesLabel = 'OpenAI API (Responses)';
const geminiLabel = 'Google Cloud API (Generate Content)';
const decisionsLabel = 'Google Cloud API (Decisions)';
// These IDs only identify fixtures in the synthetic account response below.
const syntheticModel = 'gpt-6-luna';
const datedModel = 'gpt-5.5-2026-04-23';
const retiredModel = 'gpt-6-sol';
const plannedByAccount = 'gpt-5.5';
const plannedByOpenAi = 'gpt-4.1-mini-2025-04-14';
const plannedDate = '2099-01-14';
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
  const listed = (data: readonly unknown[]) =>
    ({
      ok: true,
      status: 200,
      url: 'https://api.openai.com/v1/models',
      json: async () => ({ data }),
    }) as Response;
  const fetch = jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(
      listed([
        { id: 'tts-1' },
        { id: 'gpt-realtime-2.1' },
        { id: 'gpt-transcribe' },
        { id: 'gpt-audio-1.5' },
        { id: 'omni-moderation-latest' },
        { id: 'gpt-image-2.6-sunburst' },
        { id: 'new-model-with-no-endpoint-evidence' },
        { id: retiredModel, shutdown_date: '2000-01-01' },
        { id: plannedByAccount, shutdown_date: plannedDate },
        { id: plannedByOpenAi, shutdown_date: null },
        { id: 'gpt-4.1-2025-04-14' },
        { id: 'gpt-4o-mini-2024-07-18' },
        { id: datedModel },
        { id: syntheticModel },
        { id: datedModel },
      ]),
    );
  try {
    await providerSelectionStore.clear();
    await voiceSettingsStore.setAccountKey('synthetic-responses-key');
    const view = await render(route());
    await openFeatureModelChoices('conversation', responsesLabel);
    expect(systemChoices(conversationModel)).toEqual([]);
    await fireEvent.press(screen.getByTestId('conversation-responses-refresh'));
    await waitFor(() =>
      expect(
        systemChoices(conversationModel).map(({ label }) => label),
      ).toEqual([datedModel, syntheticModel]),
    );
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
    expect(systemChoices(conversationModel).map(({ label }) => label)).toEqual([
      datedModel,
      syntheticModel,
    ]);
    expect(fetch).toHaveBeenCalledTimes(1);
    // A fresh withdrawal of new adoption does not replace an expert's stored choice.
    fetch.mockResolvedValueOnce(
      listed([
        { id: datedModel },
        { id: syntheticModel, shutdown_date: plannedDate },
      ]),
    );
    await fireEvent.press(screen.getByTestId('conversation-responses-refresh'));
    await waitFor(() =>
      expect(
        systemChoices(conversationModel).map(({ label }) => label),
      ).toEqual([datedModel]),
    );
    expect(
      await resolveSelectedAiProvider({}, undefined, 'conversation-text'),
    ).toMatchObject({
      status: 'ready',
      modelId: syntheticModel,
    });
    const deadline = jest
      .spyOn(Date, 'now')
      .mockReturnValue(Date.parse(plannedDate + 'T00:00:00.000Z'));
    try {
      await expect(
        resolveSelectedAiProvider({}, undefined, 'conversation-text'),
      ).resolves.toMatchObject({ status: 'unavailable' });
    } finally {
      deadline.mockRestore();
    }
    await act(async () => {
      await voiceSettingsStore.setAccountKey('synthetic-replacement-key');
    });
    expect(
      await resolveSelectedAiProvider({}, undefined, 'conversation-text'),
    ).toMatchObject({ status: 'unavailable' });
    expect(await providerSelectionStore.loadStrict()).toEqual({
      providerId: 'openai-api-responses',
      modelId: syntheticModel,
    });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(start).not.toHaveBeenCalled();
  } finally {
    random.mockRestore();
    fetch.mockRestore();
    sqlite.close();
  }
});
