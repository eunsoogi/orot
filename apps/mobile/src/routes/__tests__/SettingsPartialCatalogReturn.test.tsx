import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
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

test('returns from Schedule with an exact saved Conversation row beside a partial same-owner cache', async () => {
  const { files, listModels, selectionStore, route } = settingsCatalogFixture();
  const savedTitle = 'Synthetic exact saved model';
  const cachedTitle = 'Synthetic cached alternate model';
  const loadTitle = jest.fn(async () => savedTitle);
  Object.assign(selectionStore, { loadTitle });
  files.set('com.orot.mobile.chatgpt-display-catalog.v1.synthetic-owner', {
    username: 'chatgpt-display-catalog',
    password: JSON.stringify({
      epoch: 'a'.repeat(64),
      models: [{ slug: 'cached-alternate', displayName: cachedTitle }],
    }),
  });
  const awaitedSelection = await selectionStore.load();
  await render(route());
  expect(await screen.findByText(cachedTitle)).toBeTruthy();
  await fireEvent.press(screen.getByTestId('model-tab-calendar'));
  await waitFor(() =>
    expect(screen.getByTestId('calendar-model-refresh')).toBeEnabled(),
  );
  expect(screen.queryByText(cachedTitle)).toBeNull();
  await fireEvent.press(screen.getByTestId('model-tab-language'));

  function row(title: string) {
    return screen
      .getAllByRole('radio')
      .find(item => within(item).queryByText(title));
  }
  expect(await screen.findByText(cachedTitle)).toBeTruthy();
  expect(row(cachedTitle)).not.toBeSelected();
  expect(row(cachedTitle)).toBeDisabled();
  await waitFor(() =>
    expect(loadTitle).toHaveBeenCalledWith(awaitedSelection, 'a'.repeat(64)),
  );
  expect(await screen.findByText(savedTitle)).toBeTruthy();
  expect(row(savedTitle)).toBeSelected();
  expect(row(savedTitle)).toBeDisabled();
  await fireEvent.press(row(savedTitle)!);
  expect(screen.queryByTestId('provider-selection-confirm')).toBeNull();
  expect(listModels).not.toHaveBeenCalled();
  expect(selectionStore.save).not.toHaveBeenCalled();
  expect(selectionStore.clear).not.toHaveBeenCalled();
});
