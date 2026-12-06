import { fireEvent, render, screen } from '@testing-library/react-native';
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

// The settings guidance lists calendar classification as unsupported for both vendors,
// so the Calendar tab, the consent catalog and routing must all agree.
it('keeps connected API-key models out of the Calendar tab candidates', async () => {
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
  expect(options.map(option => option.provider.id)).toEqual([
    'anthropic-api',
    'gemini-api',
  ]);
  await render(
    <ProviderSelectionScreen
      presentation="settings-provider"
      options={[createAppleSelectionOption('available'), ...options]}
      requirements={{ inputTypes: ['text'] as const }}
      selectionStore={
        { load: async () => null, save: jest.fn(), clear: jest.fn() } as never
      }
    />,
  );
  // The conversation tab still offers both vendors.
  expect(screen.getAllByText('claude-synthetic').length).toBeGreaterThan(0);
  expect(screen.getAllByText('gemini-synthetic').length).toBeGreaterThan(0);
  await fireEvent.press(screen.getByTestId('model-tab-calendar'));
  await screen.findByTestId('calendar-model-settings');
  expect(
    screen.queryByTestId('settings-provider-api-panel-anthropic-api'),
  ).toBeNull();
  expect(
    screen.queryByTestId('settings-provider-api-panel-gemini-api'),
  ).toBeNull();
  expect(screen.queryByText(/claude-synthetic|gemini-synthetic/)).toBeNull();
  expect(calendarModelStore.save).not.toHaveBeenCalled();
});

it.each(['anthropic-api', 'gemini-api'])(
  'a stored %s calendar choice never resolves and has no calendar permission',
  async providerId => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    const resolved = await resolveCalendarModel({
      selectionStore: {
        load: async () => ({ providerId, modelId: 'synthetic' }),
        save: async () => undefined,
        clear: async () => undefined,
      } as never,
    });
    expect(resolved.status).toBe('unavailable');
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();

    expect(settingsPermissionsForFeature('calendar', providerId)).toEqual([]);
    const [calendarPermission] = settingsPermissionsForFeature('calendar');
    expect(
      isCatalogDomainPermission(
        'calendar',
        'model',
        calendarPermission!,
        providerId,
      ),
    ).toBe(false);
    // Providers outside the API-key registry keep their calendar permission.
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
