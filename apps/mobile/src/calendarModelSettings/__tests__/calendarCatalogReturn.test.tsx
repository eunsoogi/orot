import { mockKeychain } from '../../providers/apiKey/testSupport/mockApiKeychain';
import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { createAppleSelectionOption } from '../../providers/selection/options';
import { createVoiceSettingsStore } from '../../voiceSettings/createVoiceSettingsStore';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import {
  ModelSettingsServicesContext,
  type ModelSettingsServices,
} from '../../agent/execution/ModelSettingsServices';
import { modelSettingsSelectionFixture } from '../../agent/execution/testSupport/modelSettingsServiceFixture';
import { createCalendarDecisionsOption } from '../../providers/calendarDecisions/calendarDecisionsAdapter';
import { CalendarModelSettingsPanel } from '../CalendarModelSettingsPanel';

const service = 'com.orot.mobile.voice-settings.v1';
const endpoint = 'https://api.openai.com/v1/models';
const fakeKey = 'synthetic-calendar-key';
const apple = createAppleSelectionOption('available', 4096);
const saved = { providerId: 'openai-api-decisions', modelId: 'gpt-6-luna' };
const calendar: ModelSettingsServices['calendar'] =
  modelSettingsSelectionFixture();
const saveConsent = jest.fn();
const installTransport = mockNativeModulePerTest('CalendarDecisionsTransport');
const post = jest.fn(async () => {
  throw new Error('Calendar settings must not invoke the model');
});
const cancel = jest.fn();
const refresh = () => screen.getByTestId('calendar-model-refresh');
const api = () => screen.getByTestId('provider-option-1');

async function mount(reuseApproval?: ModelSettingsServices['reuseApproval']) {
  const view = await render(
    <ModelSettingsServicesContext.Provider
      value={{
        voice: voiceSettingsStore,
        calendar,
        calendarOption: createCalendarDecisionsOption,
        reuseApproval,
        saveConsent,
      }}
    >
      <CalendarModelSettingsPanel options={[apple]} onBusyChange={jest.fn()} />
    </ModelSettingsServicesContext.Provider>,
  );
  await waitFor(() => expect(refresh()).not.toBeDisabled());
  return view;
}

beforeEach(async () => {
  jest.clearAllMocks();
  mockKeychain.items.clear();
  await voiceSettingsStore.setAccountKey(fakeKey);
  mockKeychain.module.setGenericPassword.mockClear();
  jest.mocked(calendar.load).mockResolvedValue(saved);
  installTransport({ post, cancel });
});

afterEach(() => {
  expect(post).not.toHaveBeenCalled();
  expect(cancel).not.toHaveBeenCalled();
  jest.restoreAllMocks();
});

test('reopens the saved API row first from exact durable account cache; failed refresh does not make it selectable', async () => {
  const request = jest
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('Synthetic offline'))
    .mockResolvedValueOnce({
      url: endpoint,
      status: 200,
      ok: true,
      json: async () => ({
        data: [saved.modelId, 'gpt-6'].map(id => ({ id })),
      }),
    } as Response);
  const first = await mount();
  expect(request).not.toHaveBeenCalled();
  await fireEvent.press(refresh());
  expect(await screen.findByText('GPT-6 Luna')).toBeTruthy();
  await waitFor(() => expect(api()).not.toBeDisabled());
  expect(within(api()).getByText(saved.modelId)).toBeTruthy();
  expect(screen.queryByText('gpt-6')).toBeNull();
  expect(request.mock.calls).toEqual([
    [
      endpoint,
      expect.objectContaining({
        redirect: 'error',
        headers: { Authorization: `Bearer ${fakeKey}` },
      }),
    ],
  ]);
  expect(request.mock.calls[0]?.[1]?.body).toBeUndefined();
  const cached = mockKeychain.items.get(
    `${service}.meal-menu-model-catalog.v1`,
  );
  expect(cached).toMatchObject({
    account: 'voice-model-catalog-display',
    accessible: 'device-only',
  });
  expect(cached?.password).not.toContain(fakeKey);
  // A new store instance has no in-process catalog and must read the vault.
  const cold = createVoiceSettingsStore({
    service,
    beginSettingsMutation: () => () => {},
    beginCredentialMutation: () => () => {},
  });
  await expect(cold.loadMenuResponsesCatalog(0)).resolves.toEqual([
    saved.modelId,
    'gpt-6',
  ]);
  expect(request).toHaveBeenCalledTimes(1);

  await first.unmount();
  const second = await mount();
  expect(await screen.findByText('GPT-6 Luna')).toBeTruthy();
  expect(within(api()).getByText(saved.modelId)).toBeTruthy();
  expect(within(api()).getByText('일정만')).toBeTruthy();
  const choices = screen.getAllByTestId(
    /^(calendar-model-group-openai-api|provider-choices-content)$/,
  );
  expect(choices[0]?.props.testID).toBe('calendar-model-group-openai-api');
  const account = within(screen.getByTestId('calendar-account-details'));
  // The badge stays beside the status line; the name lives in the section heading.
  const title = account.getByTestId('calendar-account-connection');
  const badge = account.getByText('Decisions');
  expect(badge.parent).toBe(title.parent);
  expect(StyleSheet.flatten(title.parent?.props.style)?.flexDirection).toBe(
    'row',
  );
  expect(screen.getAllByText('Decisions')).toHaveLength(1);
  expect(screen.queryByTestId('calendar-current-model-card')).toBeNull();
  expect(api().props.accessibilityState.selected).toBe(true);
  expect(api()).toBeDisabled();
  expect(request).toHaveBeenCalledTimes(1);
  await fireEvent.press(refresh());
  await waitFor(() => expect(refresh()).not.toBeDisabled());
  expect(api().props.accessibilityState.selected).toBe(true);
  expect(api()).toBeDisabled();
  await fireEvent.press(api());
  expect(screen.queryByTestId('provider-selection-confirmation')).toBeNull();
  expect(calendar.save).not.toHaveBeenCalled();
  expect(saveConsent).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(2);

  await act(async () => {
    await voiceSettingsStore.setAccountKey(
      'synthetic-replacement-calendar-key',
    );
  });
  expect(screen.queryByText('GPT-6 Luna')).toBeNull();
  await second.unmount();
  await mount();
  expect(screen.queryByText('GPT-6 Luna')).toBeNull();
  await expect(cold.loadMenuResponsesCatalog(0)).resolves.toEqual([]);
  expect(request).toHaveBeenCalledTimes(2);
});

test.each([true, false])(
  'an already approved API selection may be shown with a check before the first catalog, not activated: %s',
  async approved => {
    const request = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('Passive read must not fetch'));
    const reuseApproval: NonNullable<ModelSettingsServices['reuseApproval']> =
      jest.fn(
        async ({ option, slot, signal, isCurrent }, store) =>
          approved &&
          slot === 'calendar' &&
          isCurrent() &&
          !signal.aborted &&
          option.provider.id === saved.providerId &&
          option.modelId === saved.modelId &&
          store === calendar,
      );
    await mount(reuseApproval);
    expect(reuseApproval).toHaveBeenCalledTimes(1);
    if (approved) {
      expect(api().props.accessibilityState.selected).toBe(true);
      expect(api()).toBeDisabled();
      await fireEvent.press(api());
    } else {
      expect(screen.queryByText('GPT-6 Luna')).toBeNull();
    }
    expect(screen.queryByTestId('provider-selection-confirmation')).toBeNull();
    expect(request).not.toHaveBeenCalled();
    expect(calendar.save).not.toHaveBeenCalled();
    expect(saveConsent).not.toHaveBeenCalled();
    expect(mockKeychain.module.setGenericPassword).not.toHaveBeenCalled();
  },
);

test.each([
  [200, true],
  [200, false],
  [403, true],
  [403, false],
] as const)(
  'shared authoritative %i withdraws the Calendar row but retains saved presentation: %s',
  async (status, selected) => {
    if (!selected) jest.mocked(calendar.load).mockResolvedValue(null);
    const request = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('Synthetic offline'))
      .mockResolvedValueOnce({
        url: endpoint,
        status: 200,
        ok: true,
        json: async () => ({ data: [{ id: saved.modelId }] }),
      } as Response);
    const refreshFromAnotherFeature = async () => {
      await voiceSettingsStore
        .refreshMenuResponsesCatalog(new AbortController().signal, () => true)
        .catch(() => undefined);
    };

    await mount();
    await fireEvent.press(refresh());
    await waitFor(() => expect(api()).not.toBeDisabled());
    await act(refreshFromAnotherFeature);
    expect(api()).not.toBeDisabled();

    request.mockResolvedValueOnce({
      url: endpoint,
      status,
      ok: status === 200,
      json: async () => ({ data: [{ id: 'gpt-6-sol' }] }),
    } as Response);
    await act(refreshFromAnotherFeature);
    if (selected) {
      expect(api()).toBeDisabled();
      expect(api().props.accessibilityState.selected).toBe(true);
      expect(within(api()).getByText(saved.modelId)).toBeTruthy();
      await fireEvent.press(api());
    } else {
      expect(screen.queryByText('GPT-6 Luna')).toBeNull();
    }
    expect(screen.queryByTestId('provider-selection-confirmation')).toBeNull();
    expect(calendar.save).not.toHaveBeenCalled();
    expect(saveConsent).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(3);
  },
);
