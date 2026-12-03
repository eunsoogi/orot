import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { providerFailure, providerSuccess } from '@orot/model-runtime';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { calendarModelStore } from '../../calendarModelSettings/calendarModelStore';
import { settingsCatalogFixture } from '../testSupport/settingsCatalogFixture';

jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: () => undefined,
}));
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' },
  getGenericPassword: jest.fn(),
  setGenericPassword: jest.fn(),
}));
jest.mock('../../providers/chatGPTConsentIdentity', () => ({
  chatGPTCredentialMutation: { subscribe: jest.fn(), capture: jest.fn() },
  readChatGPTConsentCredential: jest.fn(),
}));
jest.mock('../../voiceSettings/voiceRuntimeCapability', () => ({
  hasLiveVoiceRuntime: () => true,
  hasLiveResponsesRuntime: () => true,
}));
jest.mock('../../voiceSettings/liveResponsesSettings', () => ({
  loadLiveResponsesSettings: jest.fn(),
}));
jest.mock('../../voiceSettings/voiceSettingsStore', () => ({
  voiceSettingsStore: {
    load: jest.fn(),
    save: jest.fn(),
    accountStatus: jest.fn(),
    accountRevisionMatches: jest.fn(),
    discoverModels: jest.fn(),
    consentAccountEpoch: jest.fn(),
    subscribe: jest.fn(),
    loadDisplayModelCatalog: jest.fn(),
  },
}));
jest.mock('../../calendarModelSettings/calendarModelStore', () => ({
  calendarModelStore: { load: jest.fn(), save: jest.fn(), clear: jest.fn() },
}));

beforeEach(() => jest.clearAllMocks());

test('reopens all three tabs with owner-scoped saved choices and read-only catalogs', async () => {
  const { files, listModels, selectionStore, route, replaceCredential } =
    settingsCatalogFixture();
  const first = await render(route());
  await waitFor(() =>
    expect(screen.getByTestId('settings-provider-load-models')).toBeEnabled(),
  );
  await fireEvent.press(screen.getByTestId('settings-provider-load-models'));
  await screen.findByText('Synthetic saved model');
  await waitFor(() => expect(files.size).toBeGreaterThan(0));
  await fireEvent.press(screen.getByTestId('model-tab-calendar'));
  await waitFor(() =>
    expect(screen.getByTestId('calendar-model-refresh')).toBeEnabled(),
  );
  await fireEvent.press(screen.getByTestId('calendar-model-refresh'));
  await screen.findByText('GPT-6 Luna');
  await first.unmount();
  listModels.mockClear();
  jest.mocked(voiceSettingsStore.discoverModels).mockClear();

  const reopened = await render(route());
  const chatRow = await screen.findByText('Synthetic saved model');
  const chatRadio = screen
    .getAllByRole('radio')
    .find(row => row.props.accessibilityState?.selected);
  expect(chatRadio).toContainElement(chatRow);
  expect(chatRadio).toBeDisabled();
  expect(
    screen.getAllByTestId(/^settings-provider-(connected|local)-panel$/)[0],
  ).toBe(screen.getByTestId('settings-provider-connected-panel'));
  expect(listModels).not.toHaveBeenCalled();
  listModels.mockResolvedValue(
    providerFailure({
      code: 'provider_unavailable',
      message: 'Offline',
      retryable: true,
    }),
  );
  await fireEvent.press(screen.getByTestId('settings-provider-load-models'));
  expect(screen.getByText('Synthetic saved model')).toBeTruthy();
  expect(selectionStore.save).not.toHaveBeenCalled();

  await fireEvent.press(screen.getByTestId('model-tab-calendar'));
  expect(await screen.findByText('GPT-6 Luna')).toBeTruthy();
  await waitFor(() => {
    const calendarRow = screen
      .getAllByRole('radio')
      .find(
        row =>
          row.props.accessibilityState?.selected &&
          within(row).queryByText('GPT-6 Luna'),
      );
    expect(calendarRow).toBeDisabled();
  });
  expect(
    screen.getAllByTestId(
      /^(calendar-model-group-openai-api|provider-choices-content)$/,
    )[0].props.testID,
  ).toBe('calendar-model-group-openai-api');
  expect(voiceSettingsStore.discoverModels).not.toHaveBeenCalled();
  jest
    .mocked(voiceSettingsStore.discoverModels)
    .mockRejectedValueOnce(new Error('network'));
  await fireEvent.press(screen.getByTestId('calendar-model-refresh'));
  expect(
    screen
      .getAllByRole('radio')
      .find(row => row.props.accessibilityState?.selected),
  ).toBeDisabled();
  expect(calendarModelStore.save).not.toHaveBeenCalled();

  await fireEvent.press(screen.getByTestId('model-tab-voice'));
  await waitFor(() =>
    expect(screen.getByTestId('voice-tool-model-gpt-6-sol')).toHaveProp(
      'accessibilityState',
      expect.objectContaining({ selected: true, disabled: true }),
    ),
  );
  expect(screen.getByTestId('voice-model-gpt-live-1.1')).toHaveProp(
    'accessibilityState',
    expect.objectContaining({ selected: true, disabled: true }),
  );
  expect(screen.getByTestId('live-voice-language')).toHaveProp(
    'accessibilityValue',
    { text: '한국어' },
  );
  expect(screen.getByTestId('live-voice-voice')).toHaveProp(
    'accessibilityValue',
    { text: '노을 · 한국어' },
  );
  expect(screen.getByTestId('live-voice-language')).toBeDisabled();
  expect(screen.getByTestId('voice-settings-save')).toBeDisabled();
  jest
    .mocked(voiceSettingsStore.discoverModels)
    .mockRejectedValueOnce(new Error('network'));
  await fireEvent.press(screen.getByTestId('voice-model-refresh'));
  expect(screen.getByTestId('voice-tool-model-gpt-6-sol')).toBeDisabled();
  expect(screen.getByTestId('voice-settings-save')).toBeDisabled();
  await act(async () => replaceCredential());
  await waitFor(() =>
    expect(screen.queryByTestId('live-voice-language')).toBeNull(),
  );
  expect(screen.queryByTestId('voice-tool-model-gpt-6-sol')).toBeNull();
  expect(screen.getByTestId('voice-settings-save')).toBeDisabled();
  await fireEvent.press(screen.getByTestId('model-tab-calendar'));
  await waitFor(() => expect(screen.queryByText('GPT-6 Luna')).toBeNull());
  await fireEvent.press(screen.getByTestId('model-tab-language'));
  await waitFor(() =>
    expect(screen.queryByText('Synthetic saved model')).toBeNull(),
  );
  expect(selectionStore.save).not.toHaveBeenCalled();
  expect(calendarModelStore.save).not.toHaveBeenCalled();
  expect(voiceSettingsStore.save).not.toHaveBeenCalled();
  await reopened.unmount();
});

test('does not mount or cache a Conversation catalog returned for the retired credential', async () => {
  const { files, listModels, route, replaceCredential, selectionStore } =
    settingsCatalogFixture();
  let release!: (value: unknown) => void;
  // The account ID stays the same, while the credential that authorized the fetch changes.
  listModels.mockImplementationOnce(
    () => new Promise(resolve => (release = resolve)),
  );
  await render(route());
  const refresh = () => screen.getByTestId('settings-provider-load-models');
  await waitFor(() => expect(refresh()).toBeEnabled());
  const pending = fireEvent.press(refresh());
  await waitFor(() => expect(listModels).toHaveBeenCalledTimes(1));
  await act(async () => replaceCredential());
  await act(async () =>
    release(
      providerSuccess([
        {
          slug: 'retired-model',
          displayName: 'Synthetic retired catalog result',
        },
      ]),
    ),
  );
  await pending;
  expect(screen.queryByText('Synthetic retired catalog result')).toBeNull();
  expect(files.size).toBe(0);
  await waitFor(() => expect(refresh()).toBeEnabled());
  await fireEvent.press(refresh());
  expect(await screen.findByText('Synthetic saved model')).toBeVisible();
  expect(selectionStore.save).not.toHaveBeenCalled();
});

test('starts without cached choices and does not restore an unsaved voice draft', async () => {
  const { route, selectionStore, listModels } = settingsCatalogFixture();
  selectionStore.load.mockImplementation(async () => null as never);
  jest.mocked(calendarModelStore.load).mockResolvedValue(null);
  jest.mocked(voiceSettingsStore.load).mockResolvedValue({
    mode: 'local',
    model: 'apple-system-speech',
    hasApiKey: true,
  });
  jest.mocked(voiceSettingsStore.loadDisplayModelCatalog).mockResolvedValue([]);
  const first = await render(route());
  await waitFor(() =>
    expect(screen.getByTestId('settings-provider-load-models')).toBeEnabled(),
  );
  expect(screen.queryByText('Synthetic saved model')).toBeNull();
  expect(listModels).not.toHaveBeenCalled();
  expect(
    screen
      .getAllByRole('radio')
      .every(row => !row.props.accessibilityState?.selected),
  ).toBe(true);
  await fireEvent.press(screen.getByTestId('model-tab-calendar'));
  await waitFor(() =>
    expect(screen.getByTestId('calendar-model-refresh')).toBeEnabled(),
  );
  expect(screen.queryByText('GPT-6 Luna')).toBeNull();
  expect(calendarModelStore.save).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('model-tab-voice'));
  await waitFor(() =>
    expect(screen.getByTestId('voice-model-refresh')).toBeEnabled(),
  );
  expect(screen.queryByTestId('voice-tool-model-gpt-6-sol')).toBeNull();
  expect(voiceSettingsStore.discoverModels).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('voice-model-refresh'));
  await fireEvent.press(await screen.findByTestId('voice-model-gpt-live-1.1'));
  await fireEvent.press(screen.getByTestId('voice-tool-model-gpt-6-sol'));
  expect(screen.getByTestId('voice-settings-save')).toBeEnabled();
  expect(voiceSettingsStore.save).not.toHaveBeenCalled();
  await first.unmount();
  const reopened = await render(route());
  await fireEvent.press(screen.getByTestId('model-tab-voice'));
  await waitFor(() =>
    expect(screen.getByTestId('voice-model-apple-system-speech')).toHaveProp(
      'accessibilityState',
      expect.objectContaining({ selected: true }),
    ),
  );
  expect(screen.queryByTestId('voice-tool-model-gpt-6-sol')).toBeNull();
  expect(voiceSettingsStore.save).not.toHaveBeenCalled();
  await reopened.unmount();
});
