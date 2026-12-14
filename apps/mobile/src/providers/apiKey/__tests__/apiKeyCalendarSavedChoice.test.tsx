import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { calendarModelStore } from '../../../calendarModelSettings/calendarModelStore';
import { CalendarModelSettingsPanel } from '../../../calendarModelSettings/CalendarModelSettingsPanel';
import { voiceSettingsStore } from '../../../voiceSettings/voiceSettingsStore';
import { createAppleSelectionOption } from '../../selection/options';
import type { ProviderSelectionOption } from '../../selection/types';
import type { ApiHttpResponse } from '../apiKeyProviderTypes';
import { apiKeyProviders } from '../apiKeyProviderRegistry';
import { createApiKeyCredentialStore } from '../apiKeyCredentialStore';
import {
  loadApiKeyCatalogOptions,
  type ApiKeyCatalogState,
} from '../apiKeySelectionOptions';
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
const apple = createAppleSelectionOption('available');

beforeEach(() => {
  mockKeychain.items.clear();
  jest.mocked(calendarModelStore.load).mockResolvedValue(null);
  jest.mocked(calendarModelStore.save).mockResolvedValue();
  jest
    .mocked(voiceSettingsStore.accountStatus)
    .mockResolvedValue({ connected: false, revision: 1 } as never);
});

/** Loads each vendor through the real catalog path with a stored synthetic key. */
async function loadVendors(reply: (id: string) => ApiHttpResponse | 'offline') {
  const options: ProviderSelectionOption[] = [];
  const states: Record<string, ApiKeyCatalogState> = {};
  for (const descriptor of [anthropic!, gemini!]) {
    const store = createApiKeyCredentialStore(descriptor);
    await store.saveKey(`synthetic-${descriptor.id}`);
    const loaded = await loadApiKeyCatalogOptions(descriptor, {
      storeFor: () => store,
      transport: syntheticApiHttp(reply(descriptor.id)).transport,
    });
    options.push(...loaded.options);
    states[descriptor.id] = loaded.state;
  }
  return { options, states };
}

const mount = (
  options: readonly ProviderSelectionOption[],
  states: Readonly<Record<string, ApiKeyCatalogState>>,
) =>
  render(
    <CalendarModelSettingsPanel
      options={[apple, ...options]}
      apiKeyCatalog={{ refreshing: false, refresh: jest.fn(), states }}
      onBusyChange={jest.fn()}
    />,
  );

it.each([
  ['anthropic-api', 'claude-synthetic'],
  ['gemini-api', 'gemini-synthetic'],
])(
  'keeps a saved %s calendar choice visible and selected when its catalog fails',
  async (providerId, modelId) => {
    jest
      .mocked(calendarModelStore.load)
      .mockResolvedValue({ providerId, modelId } as never);
    const { options, states } = await loadVendors(() => 'offline');
    expect(options).toEqual([]);
    expect(states[providerId]).toMatchObject({ status: 'failed' });
    await mount(options, states);
    const panel = within(
      await screen.findByTestId(`settings-provider-api-panel-${providerId}`),
    );
    expect(panel.getAllByText(modelId)).toHaveLength(1);
    expect(
      panel.getByText('모델 목록을 불러오지 못했어요. 새로고침해 주세요.'),
    ).toBeTruthy();
    // Read-only: shown as the selection, never pressable or sendable.
    const row = panel
      .getAllByTestId(/^provider-option-/)
      .find(node => within(node).queryAllByText(modelId).length > 0)!;
    expect(row.props.accessibilityState).toEqual({
      disabled: true,
      selected: true,
    });
    // Like a saved ChatGPT choice, the saved vendor's section leads the list.
    const tree = JSON.stringify(screen.toJSON());
    const at = (id: string) => tree.indexOf(`"testID":"${id}"`);
    const others = ['settings-provider-local-panel']
      .concat(['anthropic-api', 'gemini-api'].filter(id => id !== providerId))
      .map(id =>
        id.endsWith('panel') ? id : `settings-provider-api-panel-${id}`,
      )
      .filter(id => at(id) >= 0);
    expect(others.length).toBeGreaterThan(0);
    for (const id of others)
      expect(at(`settings-provider-api-panel-${providerId}`)).toBeLessThan(
        at(id),
      );
    // The ChatGPT section is not invented for an API-key read-only row.
    expect(screen.queryByTestId('settings-provider-chatgpt-panel')).toBeNull();
  },
);

it('shows no read-only row for a saved vendor whose key is gone', async () => {
  jest.mocked(calendarModelStore.load).mockResolvedValue({
    providerId: 'anthropic-api',
    modelId: 'claude-x',
  } as never);
  await mount([], {
    'anthropic-api': { status: 'disconnected' },
    'gemini-api': { status: 'disconnected' },
  });
  await waitFor(() =>
    expect(screen.getByTestId('calendar-model-settings')).toBeTruthy(),
  );
  expect(screen.queryByTestId(/settings-provider-api-panel-/)).toBeNull();
});

it('names each vendor in its refresh label and locks the headers while saving', async () => {
  const { options, states } = await loadVendors(id =>
    id === 'anthropic-api'
      ? { status: 200, json: { data: [{ id: 'claude-synthetic' }] } }
      : {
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
  );
  await mount(options, states);
  const labels = ['anthropic-api', 'gemini-api'].map(
    id =>
      screen.getByTestId(`${id}-model-refresh`).props
        .accessibilityLabel as string,
  );
  expect(labels).toEqual([
    'Claude API 모델 새로고침',
    'Gemini API 모델 새로고침',
  ]);
  const all = screen
    .getAllByTestId(/-model-refresh$/)
    .map(node => node.props.accessibilityLabel as string);
  expect(all.length).toBeGreaterThan(2);
  expect(new Set(all).size).toBe(all.length);
  await fireEvent.press(screen.getAllByText('claude-synthetic')[0]!);
  await fireEvent.press(screen.getByTestId('provider-selection-confirm'));
  // Saving starts with the consent review and lasts until the write settles.
  await waitFor(() =>
    expect(
      screen.getByTestId('anthropic-api-model-refresh').props.accessibilityState
        ?.disabled,
    ).toBe(true),
  );
  expect(
    screen.getByTestId('gemini-api-model-refresh').props.accessibilityState
      ?.disabled,
  ).toBe(true);
});

it('keeps a missing saved model checked alongside the same vendor’s live choices', async () => {
  jest.mocked(calendarModelStore.load).mockResolvedValue({
    providerId: 'anthropic-api',
    modelId: 'claude-removed',
  } as never);
  const { options, states } = await loadVendors(id =>
    id === 'anthropic-api'
      ? { status: 200, json: { data: [{ id: 'claude-current' }] } }
      : 'offline',
  );
  await mount(options, states);
  const row = await screen.findByRole('radio', { name: 'claude-removed' });
  expect(row).toBeDisabled();
  expect(row.props.accessibilityState.selected).toBe(true);
  expect(screen.getAllByText('claude-removed')).toHaveLength(1);
  expect(screen.getAllByText('claude-current').length).toBeGreaterThan(0);
  expect(calendarModelStore.save).not.toHaveBeenCalled();
});
