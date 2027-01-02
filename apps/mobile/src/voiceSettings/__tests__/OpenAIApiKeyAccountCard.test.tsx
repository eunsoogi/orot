import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { Linking } from 'react-native';
import { t } from '../../i18n';
import { apiKeyConnectionError } from '../../providers/apiKey/useApiKeyAccount';
import { OpenAIApiKeyAccountCard } from '../OpenAIApiKeyAccountCard';
import { voiceSettingsStore } from '../voiceSettingsStore';
jest.mock('../voiceSettingsStore', () => ({
  voiceSettingsStore: { accountStatus: jest.fn(), setAccountKey: jest.fn() },
}));
const id = 'openai-api';
const provider = 'OpenAI API';
beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(voiceSettingsStore.accountStatus)
    .mockResolvedValue({ connected: true, revision: 1 });
  jest.mocked(voiceSettingsStore.setAccountKey).mockResolvedValue();
});
const ready = async () => {
  const view = await render(<OpenAIApiKeyAccountCard />);
  await waitFor(() => expect(view.getByTestId(`${id}-edit`)).toBeEnabled());
  return view;
};

it('writes the existing voice settings record and never reveals the stored key', async () => {
  const view = await ready();
  expect(view.queryByTestId(`${id}-key`)).toBeNull();
  await fireEvent.press(view.getByTestId(`${id}-edit`));
  expect(view.getByTestId(`${id}-key`).props.value).toBe('');
  await fireEvent.changeText(view.getByTestId(`${id}-key`), 'synthetic-test');
  await fireEvent.press(view.getByTestId(`${id}-connect`));
  await waitFor(() =>
    expect(voiceSettingsStore.setAccountKey).toHaveBeenCalledWith(
      'synthetic-test',
    ),
  );
  await waitFor(() => expect(view.queryByTestId(`${id}-key`)).toBeNull());
  await fireEvent.press(view.getByTestId(`${id}-remove`));
  await waitFor(() =>
    expect(voiceSettingsStore.setAccountKey).toHaveBeenLastCalledWith(''),
  );
  await waitFor(() =>
    expect(view.getByTestId(`${id}-account-connection`)).toHaveTextContent(
      t('apiKeyCard.disconnected'),
    ),
  );
  expect(view.getAllByTestId('provider-account-help')).toHaveLength(1);
  expect(view.getByTestId(`${id}-key-page`)).toBeTruthy();
  // Success is the status word; no confirmation sentence is added.
  expect(view.queryByTestId(`${id}-error`)).toBeNull();
});

it('rejects a malformed key before touching storage', async () => {
  jest
    .mocked(voiceSettingsStore.accountStatus)
    .mockResolvedValue({ connected: false, revision: 0 });
  const view = await render(<OpenAIApiKeyAccountCard />);
  await waitFor(() =>
    expect(view.getByTestId(`${id}-key`).props.editable).toBe(true),
  );
  await fireEvent.changeText(view.getByTestId(`${id}-key`), 'has space');
  await fireEvent.press(view.getByTestId(`${id}-connect`));
  await waitFor(() =>
    expect(view.getByTestId(`${id}-error`)).toHaveTextContent(
      '키 형식이 올바르지 않아요. 키를 다시 확인해 주세요.',
    ),
  );
  expect(voiceSettingsStore.setAccountKey).not.toHaveBeenCalled();
});

it('keeps the provider rejection message for an invalid or expired key', () => {
  expect(apiKeyConnectionError({ status: 'failed', kind: 'invalid-key' })).toBe(
    '키가 올바르지 않거나 만료됐어요. 키를 다시 확인해 주세요.',
  );
});

it('keeps the old connection and redacts storage errors on failure', async () => {
  jest
    .mocked(voiceSettingsStore.setAccountKey)
    .mockRejectedValue(new Error('private payload'));
  const view = await ready();
  await fireEvent.press(view.getByTestId(`${id}-edit`));
  await fireEvent.changeText(view.getByTestId(`${id}-key`), 'synthetic-new');
  await fireEvent.press(view.getByTestId(`${id}-connect`));
  await waitFor(() =>
    expect(view.getByRole('alert')).toHaveTextContent(
      t('apiKeyProvider.saveFailed'),
    ),
  );
  expect(view.queryByText(/private payload/)).toBeNull();
  expect(view.getByTestId(`${id}-account-connection`)).toHaveTextContent(
    t('apiKeyCard.connected'),
  );
  await fireEvent.press(view.getByTestId(`${id}-cancel`));
  expect(view.queryByTestId(`${id}-key`)).toBeNull();
  expect(view.queryByTestId(`${id}-error`)).toBeNull();
  expect(voiceSettingsStore.setAccountKey).toHaveBeenCalledTimes(1);
});

it('says saving, not checking, and locks every action while a save is pending', async () => {
  let finish!: () => void;
  jest.mocked(voiceSettingsStore.setAccountKey).mockImplementationOnce(
    () =>
      new Promise<void>(resolve => {
        finish = resolve;
      }),
  );
  const view = await ready();
  await fireEvent.press(view.getByTestId(`${id}-edit`));
  await fireEvent.changeText(view.getByTestId(`${id}-key`), 'synthetic-only');
  await fireEvent.press(view.getByTestId(`${id}-connect`));
  expect(view.getByTestId(`${id}-account-connection`)).toHaveTextContent(
    t('apiKeyCard.saving'),
  );
  expect(view.queryByText(t('apiKeyCard.checking'))).toBeNull();
  expect(view.getAllByTestId('provider-account-help')).toHaveLength(1);
  expect(view.getByTestId(`${id}-key`).props.editable).toBe(false);
  expect(view.getByTestId(`${id}-remove`)).toBeDisabled();
  expect(view.getByTestId(`${id}-edit`)).toBeDisabled();
  expect(view.getByTestId(`${id}-cancel`)).toBeDisabled();
  await fireEvent.press(view.getByTestId(`${id}-remove`));
  expect(voiceSettingsStore.setAccountKey).toHaveBeenCalledTimes(1);
  finish();
  await waitFor(() => expect(view.queryByTestId(`${id}-key`)).toBeNull());
});

it('blocks writes and names no storage detail when status cannot be read', async () => {
  jest
    .mocked(voiceSettingsStore.accountStatus)
    .mockRejectedValue(new Error('synthetic-private-error'));
  const view = await render(<OpenAIApiKeyAccountCard />);
  await waitFor(() => expect(view.getByRole('alert')).toBeTruthy());
  expect(view.getByTestId(`${id}-account-connection`)).toHaveTextContent(
    t('apiKeyCard.readFailed'),
  );
  expect(view.queryByText(/synthetic-private-error/)).toBeNull();
  expect(view.getByTestId(`${id}-key`).props.editable).toBe(false);
  expect(view.getByTestId(`${id}-connect`)).toBeDisabled();
  expect(voiceSettingsStore.setAccountKey).not.toHaveBeenCalled();
});

it('uses shared accessibility names and the OpenAI disclosures', async () => {
  const view = await ready();
  expect(view.getByRole('header', { name: provider })).toBeTruthy();
  expect(
    view.getByRole('button', {
      name: t('apiKeyProvider.disconnect', { provider }),
    }),
  ).toBeTruthy();
  expect(
    view.getByRole('button', {
      name: t('apiKeyProvider.editKey', { provider }),
    }),
  ).toBeTruthy();
  const help = view.getByTestId('provider-account-help');
  expect(view.queryByTestId(`${id}-key`)).toBeNull();
  expect(view.getByRole('link')).toBeTruthy();
  expect(view.getByTestId(`${id}-billing`)).toBeTruthy();
  await fireEvent.press(view.getByTestId(`${id}-edit`));
  expect(view.getByLabelText(t('apiKeyProvider.apiKey', { provider }))).toBe(
    view.getByTestId(`${id}-key`),
  );
  expect(view.getByTestId(`${id}-recipient`)).toHaveTextContent(
    // The company name: each OpenAI feature reaches a differently named service.
    t('apiKeyCard.recipient', { recipient: 'OpenAI' }),
  );
  expect(view.getByTestId(`${id}-billing`)).toHaveTextContent(
    t('apiKeyCard.billing', { product: 'ChatGPT', billingEntity: 'OpenAI' }),
  );
  expect(view.getAllByTestId('provider-account-help')).toEqual([help]);
  expect(view.queryByTestId(`${id}-unsupported`)).toBeNull();
  expect(
    view.getAllByTestId(`${id}-notice`).map(line => line.props.children),
  ).toEqual([t('apiKeyCard.openAIKeyIssuance')]);
  expect(view.getAllByPlaceholderText(t('apiKeyCard.placeholder'))).toEqual([
    view.getByTestId(`${id}-key`),
  ]);
  expect(view.getByTestId(`${id}-key`)).toHaveProp('secureTextEntry', true);
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await fireEvent.press(view.getByTestId(`${id}-key-page`));
  expect(open).toHaveBeenLastCalledWith('https://platform.openai.com/api-keys');
  open.mockRestore();
});

it('retains the connected account through a refused replacement', async () => {
  const view = await render(<OpenAIApiKeyAccountCard hideHeading />);
  await waitFor(() => expect(view.getByTestId(`${id}-edit`)).toBeEnabled());
  const connection = view.getByTestId(`${id}-account-connection`);
  let reject!: () => void;
  jest.mocked(voiceSettingsStore.setAccountKey).mockImplementationOnce(
    () =>
      new Promise<void>((_, fail) => {
        reject = () => fail(new Error('synthetic rejected replacement'));
      }),
  );
  await fireEvent.press(view.getByTestId(`${id}-edit`));
  await fireEvent.changeText(view.getByTestId(`${id}-key`), 'synthetic-new');
  await fireEvent.press(view.getByTestId(`${id}-connect`));
  expect(view.getByTestId(`${id}-account-connection`)).toBe(connection);
  expect(view.queryByTestId('provider-usage-section')).toBeNull();
  expect(view.getByTestId(`${id}-connect`)).toBeDisabled();
  reject();
  await waitFor(() => expect(view.getByTestId(`${id}-error`)).toBeVisible());
  expect(view.getByTestId(`${id}-account-connection`)).toBe(connection);
  expect(view.queryByTestId('provider-usage-section')).toBeNull();
});
