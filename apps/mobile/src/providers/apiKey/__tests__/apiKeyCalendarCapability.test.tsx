import '../testSupport/mockCalendarSettings';
import { mockKeychain } from '../testSupport/mockApiKeychain';
import '../../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import ProviderSelectionScreen from '../../selection/ProviderSelectionScreen';
import { createAppleSelectionOption } from '../../selection/options';
import { calendarModelStore } from '../../../calendarModelSettings/calendarModelStore';
import { voiceSettingsStore } from '../../../voiceSettings/voiceSettingsStore';
import { resolveCalendarModel } from '../../../calendarModelSettings/resolveCalendarModel';
import {
  isCatalogDomainPermission,
  settingsPermissionsForFeature,
} from '../../../agent/execution/settingsConsentCatalog';
import { apiKeyProviders } from '../apiKeyProviderRegistry';
import type { ProviderSelectionOption } from '../../selection/types';
import { createApiKeyCredentialStore } from '../apiKeyCredentialStore';
import { loadApiKeyCatalogOptions } from '../apiKeySelectionOptions';
import {
  syntheticAnthropicModel,
  syntheticApiHttp,
} from '../testSupport/syntheticApiHttp';

const [anthropic, gemini] = apiKeyProviders;
const catalogs = {
  'anthropic-api': {
    status: 200,
    json: { data: [syntheticAnthropicModel('claude-synthetic')] },
  },
  'gemini-api': {
    status: 200,
    json: {
      models: [
        {
          name: 'models/gemini-4-carbon',
          supportedGenerationMethods: ['generateContent'],
        },
      ],
    },
  },
} as const;

beforeEach(() => {
  jest.clearAllMocks();
  mockKeychain.items.clear();
  jest.mocked(calendarModelStore.load).mockResolvedValue(null);
  jest.mocked(calendarModelStore.save).mockResolvedValue();
  jest
    .mocked(voiceSettingsStore.accountStatus)
    .mockResolvedValue({ connected: false, revision: 1 } as never);
});

async function connectedOptions() {
  const options = [];
  for (const descriptor of [anthropic!, gemini!]) {
    const store = createApiKeyCredentialStore(descriptor);
    await store.saveKey(`synthetic-${descriptor.id}`);
    const loaded = await loadApiKeyCatalogOptions(descriptor, {
      storeFor: () => store,
      explicitRefreshProvider: descriptor.id,
      transport: syntheticApiHttp(catalogs[descriptor.id]).transport,
    });
    options.push(...loaded.options);
  }
  return options;
}

const renderScreen = (
  options: readonly ProviderSelectionOption[],
  refresh = jest.fn(),
) =>
  render(
    <ProviderSelectionScreen
      presentation="settings-provider"
      options={[createAppleSelectionOption('available', 4096), ...options]}
      requirements={{ inputTypes: ['text'] as const }}
      apiKeyCatalog={{ refreshing: false, refresh }}
      selectionStore={
        { load: async () => null, save: jest.fn(), clear: jest.fn() } as never
      }
    />,
  );

it('offers connected Claude and excludes generic Gemini from Calendar without saving a choice', async () => {
  const options = await connectedOptions();
  expect(options.map(option => option.provider.id)).toEqual([
    'anthropic-api',
    'gemini-api',
  ]);
  const refresh = jest.fn();
  await renderScreen(options, refresh);
  await fireEvent.press(screen.getByTestId('model-tab-calendar'));
  const calendar = within(await screen.findByTestId('calendar-model-settings'));
  expect(
    calendar.getByTestId('settings-provider-api-panel-anthropic-api'),
  ).toBeTruthy();
  expect(
    calendar.queryByTestId('settings-provider-api-panel-gemini-api'),
  ).toBeNull();
  // A catalog entry without a display name shows its id as title and detail.
  expect(calendar.getAllByText('claude-synthetic').length).toBeGreaterThan(0);
  expect(calendar.queryByText('gemini-4-carbon')).toBeNull();
  // The compact header reloads the same shared catalog as the language tab.
  await fireEvent.press(calendar.getByTestId('anthropic-api-model-refresh'));
  expect(refresh).toHaveBeenCalledTimes(1);
  await fireEvent.press(calendar.getAllByText('claude-synthetic')[0]!);
  expect(screen.getByTestId('provider-selection-confirm')).toBeTruthy();
  // Choosing only stages the draft; consent and save come after the review.
  expect(calendarModelStore.save).not.toHaveBeenCalled();
});

it('shows no API-key models in the Calendar tab when no key is connected', async () => {
  await renderScreen([]);
  await fireEvent.press(screen.getByTestId('model-tab-calendar'));
  const calendar = within(await screen.findByTestId('calendar-model-settings'));
  expect(calendar.queryByTestId(/settings-provider-api-panel-/)).toBeNull();
  expect(calendar.queryByText(/claude-synthetic|gemini-4-carbon/)).toBeNull();
});

it('resolves a saved Claude Calendar choice to its exact recipient and permission', async () => {
  const descriptor = anthropic!;
  const providerId = descriptor.id;
  const modelId = 'claude-synthetic';
  const fetchSpy = jest.spyOn(globalThis, 'fetch');
  try {
    const loadApiKeyOptions = jest.fn(async () => ({
      state: { status: 'connected' } as never,
      options: (await connectedOptions()).filter(
        option => option.provider.id === providerId,
      ),
    }));
    const resolved = await resolveCalendarModel({
      loadApiKeyOptions,
      selectionStore: {
        load: async () => ({ providerId, modelId }),
        save: async () => undefined,
        clear: async () => undefined,
      } as never,
    });
    expect(resolved).toMatchObject({
      status: 'ready',
      modelId,
      recipient: descriptor.recipient,
      remoteProcessing: true,
    });
    expect(loadApiKeyOptions).toHaveBeenCalledWith(descriptor, {
      lifecyclePurpose: 'saved',
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  } finally {
    fetchSpy.mockRestore();
  }
  const [calendarPermission] = settingsPermissionsForFeature('calendar');
  expect(settingsPermissionsForFeature('calendar', providerId)).toEqual([
    calendarPermission,
  ]);
  for (const id of [providerId, 'openai-api-decisions', 'gemini-api'])
    expect(
      isCatalogDomainPermission('calendar', 'model', calendarPermission!, id),
    ).toBe(true);
});

it('requires reselection of a saved generic Gemini model without a lookup, network, or write', async () => {
  const stored = { providerId: 'gemini-api', modelId: 'gemini-4-carbon' };
  const selectionStore = {
    load: jest.fn(async () => stored),
    save: jest.fn(async () => undefined),
    clear: jest.fn(async () => undefined),
  };
  const loadApiKeyOptions = jest.fn();
  const fetchSpy = jest.spyOn(globalThis, 'fetch');
  try {
    const resolved = await resolveCalendarModel({
      loadApiKeyOptions,
      selectionStore,
    });
    expect(resolved).toEqual({ status: 'selection-required' });
    expect(selectionStore.load).toHaveBeenCalledTimes(1);
    expect(loadApiKeyOptions).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(selectionStore.save).not.toHaveBeenCalled();
    expect(selectionStore.clear).not.toHaveBeenCalled();
  } finally {
    fetchSpy.mockRestore();
  }
});
