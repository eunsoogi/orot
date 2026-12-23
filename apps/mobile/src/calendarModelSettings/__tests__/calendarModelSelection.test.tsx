import '../../../test-support/mocks/modelSettingsSave';
import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import { fireEvent, render, screen, act } from '@testing-library/react-native';
import { CalendarModelSettingsPanel } from '../CalendarModelSettingsPanel';
import { calendarModelStore } from '../calendarModelStore';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { createAppleSelectionOption } from '../../providers/selection/options';
import { resolveCalendarModel } from '../resolveCalendarModel';
import { resolveSelectedAiProvider } from '../../aiFeatures/integration/provider';
import { openAiCatalogRefreshFixture } from '../../voiceSettings/testSupport/openAiCatalogRefreshFixture';

jest.mock(
  '../../layout/AppButton',
  () => require('../testSupport/calendarButtonFixture').calendarButtonFixture,
);
jest.mock('../calendarModelStore', () => ({
  calendarModelStore: {
    ...jest
      .requireActual(
        '../../agent/execution/testSupport/modelSettingsServiceFixture',
      )
      .modelSettingsSelectionFixture(),
  },
}));
jest.mock('../../voiceSettings/voiceSettingsStore', () => ({
  voiceSettingsStore: {
    ...jest
      .requireActual(
        '../../agent/execution/testSupport/modelSettingsServiceFixture',
      )
      .modelSettingsVoiceFixture(),
    accountRevisionMatches: (revision: number) => revision === mockRevision,
    loadMenuResponsesCatalogProof: jest.fn(),
    refreshMenuResponsesCatalog: jest.fn(),
  },
}));
jest.mock('../../aiFeatures/integration/provider', () => ({
  resolveSelectedAiProvider: jest.fn(),
}));
const neverPost = () => {
  throw new Error('Settings catalog tests must not start native transmission');
};
const installCalendarTransport = mockNativeModulePerTest(
  'CalendarDecisionsTransport',
);
const apple = createAppleSelectionOption('available', 4096);
const store = jest.mocked(calendarModelStore);
const account = jest.mocked(voiceSettingsStore);
let mockRevision = 3;
const list = jest.fn<
  ReturnType<typeof account.refreshMenuResponsesCatalog>,
  [AbortSignal]
>();
beforeEach(() => {
  jest.clearAllMocks();
  installCalendarTransport({ post: neverPost, cancel: neverPost });
  list.mockReset();
  store.load.mockResolvedValue(null);
  store.save.mockResolvedValue();
  mockRevision = 3;
  openAiCatalogRefreshFixture(account, undefined, list);
  jest
    .mocked(voiceSettingsStore.accountStatus)
    .mockImplementation(async () => ({
      connected: true,
      revision: mockRevision,
    }));
});
it('starts unselected without inheriting or resolving the conversation choice', async () => {
  await expect(resolveCalendarModel()).resolves.toEqual({
    status: 'selection-required',
  });
  expect(resolveSelectedAiProvider).not.toHaveBeenCalled();
  expect(account.accountStatus).not.toHaveBeenCalled();
});
it('resolves Apple or ChatGPT against only the independent saved selection', async () => {
  store.load.mockResolvedValue({
    providerId: apple.provider.id,
    modelId: apple.modelId,
  });
  jest
    .mocked(resolveSelectedAiProvider)
    .mockResolvedValue({ status: 'unavailable' });
  await expect(resolveCalendarModel()).resolves.toEqual({
    status: 'unavailable',
  });
  expect(store.load).toHaveBeenCalledTimes(1);
  const snapshot = jest.mocked(resolveSelectedAiProvider).mock.calls[0][0]
    ?.selectionStore;
  await expect(snapshot?.load()).resolves.toEqual({
    providerId: apple.provider.id,
    modelId: apple.modelId,
  });
  expect(store.load).toHaveBeenCalledTimes(1);
});
it('requires confirmation and writes only the calendar selection', async () => {
  await render(
    <CalendarModelSettingsPanel options={[apple]} onBusyChange={jest.fn()} />,
  );
  expect(account.refreshMenuResponsesCatalog).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('provider-option-0'));
  expect(store.save).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('provider-selection-confirm'));
  expect(store.save).toHaveBeenCalledWith({
    providerId: apple.provider.id,
    modelId: apple.modelId,
  });
});
it('offers only the documented Decisions model returned by explicit account discovery', async () => {
  list.mockResolvedValue({
    revision: 3,
    ids: ['gpt-6-luna', 'gpt-6', 'fake-decision-model'],
  });
  await render(
    <CalendarModelSettingsPanel options={[]} onBusyChange={jest.fn()} />,
  );
  expect(account.refreshMenuResponsesCatalog).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('calendar-model-refresh'));
  expect(screen.getByText('GPT-6 Luna')).toBeTruthy();
  expect(screen.queryByText('fake-decision-model')).toBeNull();
  await fireEvent.press(screen.getByTestId('provider-option-0'));
  expect(
    screen.getByText('이 모델을 사용하면 별도 OpenAI API 사용료가 청구돼요.'),
  ).toBeTruthy();
  mockRevision = 4;
  await fireEvent.press(screen.getByTestId('provider-selection-confirm'));
  expect(store.save).not.toHaveBeenCalled();
});
it('does not publish a late catalog after account replacement', async () => {
  let finish!: (result: { revision: number; ids: string[] }) => void;
  list.mockImplementation(
    () =>
      new Promise(resolve => {
        finish = resolve;
      }),
  );
  await render(
    <CalendarModelSettingsPanel options={[]} onBusyChange={jest.fn()} />,
  );
  await fireEvent.press(screen.getByTestId('calendar-model-refresh'));
  await act(() => {
    mockRevision = 4;
    jest.mocked(voiceSettingsStore.subscribe).mock.calls.at(-1)![0]();
  });
  await act(async () => {
    finish({ revision: 3, ids: ['gpt-6-luna'] });
  });
  expect(screen.queryByText('GPT-6 Luna')).toBeNull();
});
it('uses the shared compact API account card and keeps disconnected management reachable', async () => {
  jest
    .mocked(voiceSettingsStore.accountStatus)
    .mockResolvedValue({ connected: false, revision: 3 });
  const onOpenAccounts = jest.fn();
  await render(
    <CalendarModelSettingsPanel
      options={[]}
      onBusyChange={jest.fn()}
      chatGPTSetup={{
        presentation: 'settings-provider',
        accounts: [],
        selectedAccountID: null,
        statusMessage: '',
        statusIsError: false,
        actionTitle: '',
        busy: false,
        signingIn: false,
        signingOut: false,
        actionDisabled: false,
        onAccountSelected: jest.fn(),
        onAction: jest.fn(),
        onSignOut: jest.fn(),
        onCancelSignIn: jest.fn(),
        onOpenAccounts,
      }}
    />,
  );
  expect(screen.getByTestId('calendar-model-refresh')).toBeDisabled();
  expect(screen.queryByTestId('calendar-open-accounts')).toBeNull();
  expect(
    screen.queryByText('연결된 계정에서 OpenAI API 키를 등록해 주세요.'),
  ).toBeNull();
  await fireEvent.press(screen.getByTestId('calendar-account-details'));
  await fireEvent.press(screen.getByTestId('calendar-open-accounts'));
  expect(onOpenAccounts).toHaveBeenCalledTimes(1);
  expect(account.refreshMenuResponsesCatalog).not.toHaveBeenCalled();
  expect(store.save).not.toHaveBeenCalled();
});
it('keeps the compact refresh disabled until its explicit discovery finishes', async () => {
  let complete!: (value: { revision: number; ids: string[] }) => void;
  list.mockImplementation(
    () =>
      new Promise(resolve => {
        complete = resolve;
      }),
  );
  await render(
    <CalendarModelSettingsPanel options={[]} onBusyChange={jest.fn()} />,
  );
  await fireEvent.press(screen.getByTestId('calendar-model-refresh'));
  expect(screen.getByTestId('calendar-model-refresh')).toBeDisabled();
  await fireEvent.press(screen.getByTestId('calendar-model-refresh'));
  expect(account.refreshMenuResponsesCatalog).toHaveBeenCalledTimes(1);
  await act(async () => complete({ revision: 3, ids: ['gpt-6-luna'] }));
  expect(screen.getByTestId('calendar-model-refresh')).not.toBeDisabled();
  expect(screen.getByText('GPT-6 Luna')).toBeTruthy();
});
it('checks the model row rather than showing a duplicate selection card, including on reopen', async () => {
  const panel = () => (
    <CalendarModelSettingsPanel options={[apple]} onBusyChange={jest.fn()} />
  );
  const view = await render(panel());
  expect(screen.queryByTestId('calendar-current-model-card')).toBeNull();
  expect(
    screen.getByTestId('provider-option-0').props.accessibilityState.selected,
  ).toBe(false);
  await fireEvent.press(screen.getByTestId('provider-option-0'));
  expect(
    screen.getByTestId('provider-option-0').props.accessibilityState.selected,
  ).toBe(true);
  expect(store.save).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('provider-selection-confirm'));
  await view.unmount();
  store.load.mockResolvedValue({
    providerId: apple.provider.id,
    modelId: apple.modelId,
  });
  await render(panel());
  expect(
    screen.getByTestId('provider-option-0').props.accessibilityState.selected,
  ).toBe(true);
  expect(screen.queryByTestId('calendar-current-model-card')).toBeNull();
});

it.each([
  { providerId: 'gemini-api', modelId: 'gemini-ordinary-synthetic' },
  { providerId: 'openai-api-responses', modelId: 'openai-ordinary-synthetic' },
])(
  'requires a fresh Calendar decision for $providerId without rewriting the pair',
  async pair => {
    store.load.mockResolvedValue(pair);
    await expect(resolveCalendarModel()).resolves.toEqual({
      status: 'selection-required',
    });
    expect(resolveSelectedAiProvider).not.toHaveBeenCalled();
    expect(store.save).not.toHaveBeenCalled();
    await expect(store.load()).resolves.toEqual(pair);
  },
);
