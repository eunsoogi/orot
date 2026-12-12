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
  syntheticApiHttp,
  syntheticKeychain,
} from '../testSupport/syntheticApiHttp';

const mockKeychain = syntheticKeychain();
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' },
  getGenericPassword: (...args: never[]) =>
    (mockKeychain.module.getGenericPassword as (...a: never[]) => unknown)(
      ...args,
    ),
  setGenericPassword: (...args: never[]) =>
    (mockKeychain.module.setGenericPassword as (...a: never[]) => unknown)(
      ...args,
    ),
  resetGenericPassword: (...args: never[]) =>
    (mockKeychain.module.resetGenericPassword as (...a: never[]) => unknown)(
      ...args,
    ),
}));
jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../../voiceSettings/VoiceSettingsPanel', () => ({
  VoiceSettingsPanel: () => null,
}));
jest.mock(
  '../../../layout/AppButton',
  () =>
    jest.requireActual(
      '../../../calendarModelSettings/testSupport/calendarButtonFixture',
    ).calendarButtonFixture,
);
jest.mock('../../../calendarModelSettings/calendarModelStore', () => ({
  calendarModelStore: {
    ...jest
      .requireActual(
        '../../../agent/execution/testSupport/modelSettingsServiceFixture',
      )
      .modelSettingsSelectionFixture(),
    load: jest.fn(),
    save: jest.fn(),
  },
}));
jest.mock('../../../voiceSettings/voiceSettingsStore', () => ({
  voiceSettingsStore: {
    ...jest
      .requireActual(
        '../../../agent/execution/testSupport/modelSettingsServiceFixture',
      )
      .modelSettingsVoiceFixture(),
    subscribe: jest.fn(() => () => {}),
    accountStatus: jest.fn(),
    discoverModels: jest.fn(),
  },
}));

const [anthropic, gemini] = apiKeyProviders;
const catalogs = {
  'anthropic-api': {
    status: 200,
    json: { data: [{ id: 'claude-synthetic' }] },
  },
  'gemini-api': {
    status: 200,
    json: {
      models: [
        {
          name: 'models/gemini-synthetic',
          supportedGenerationMethods: ['generateContent'],
        },
      ],
    },
  },
} as const;

beforeEach(() => {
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
      options={[createAppleSelectionOption('available'), ...options]}
      requirements={{ inputTypes: ['text'] as const }}
      apiKeyCatalog={{ refreshing: false, refresh }}
      selectionStore={
        { load: async () => null, save: jest.fn(), clear: jest.fn() } as never
      }
    />,
  );

// The settings card, the Calendar tab, the consent catalog and routing all read the
// same derived registry value, so connecting a key opens the Calendar tab too.
it('offers connected API-key models in the Calendar tab without saving a choice', async () => {
  const options = await connectedOptions();
  expect(options.map(option => option.provider.id)).toEqual([
    'anthropic-api',
    'gemini-api',
  ]);
  const refresh = jest.fn();
  await renderScreen(options, refresh);
  await fireEvent.press(screen.getByTestId('model-tab-calendar'));
  const calendar = within(await screen.findByTestId('calendar-model-settings'));
  for (const id of ['anthropic-api', 'gemini-api'])
    expect(
      calendar.getByTestId(`settings-provider-api-panel-${id}`),
    ).toBeTruthy();
  // A catalog entry without a display name shows its id as title and detail.
  expect(calendar.getAllByText('claude-synthetic').length).toBeGreaterThan(0);
  expect(calendar.getAllByText('gemini-synthetic').length).toBeGreaterThan(0);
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
  expect(calendar.queryByText(/claude-synthetic|gemini-synthetic/)).toBeNull();
});

it.each(
  apiKeyProviders.map(descriptor => [descriptor.id, descriptor] as const),
)(
  'a stored %s calendar choice resolves to its own recipient and calendar permission',
  async (providerId, descriptor) => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    const loadApiKeyOptions = jest.fn(async () => ({
      state: { status: 'connected' } as never,
      options: (await connectedOptions()).filter(
        option => option.provider.id === providerId,
      ),
    }));
    const modelId =
      providerId === 'anthropic-api' ? 'claude-synthetic' : 'gemini-synthetic';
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
    expect(loadApiKeyOptions).toHaveBeenCalledWith(descriptor);
    // Resolving never sends calendar data; only the consented run does.
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();

    const [calendarPermission] = settingsPermissionsForFeature('calendar');
    expect(settingsPermissionsForFeature('calendar', providerId)).toEqual([
      calendarPermission,
    ]);
    expect(
      isCatalogDomainPermission(
        'calendar',
        'model',
        calendarPermission!,
        providerId,
      ),
    ).toBe(true);
    expect(
      isCatalogDomainPermission(
        'calendar',
        'model',
        calendarPermission!,
        'openai-api-decisions',
      ),
    ).toBe(true);
  },
);
