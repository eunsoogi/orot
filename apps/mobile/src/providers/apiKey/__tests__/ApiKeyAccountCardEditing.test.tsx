import { act, fireEvent, render } from '@testing-library/react-native';
import { t } from '../../../i18n';
import { openAIApiKeyCardProvider } from '../../../voiceSettings/openAIApiKeyCardProvider';
import type { ApiKeyConnectionResult } from '../apiKeyConnection';
import { ApiKeyAccountCard } from '../ApiKeyAccountCard';
import {
  useApiKeyAccountState,
  type ApiKeyAccountAdapter,
} from '../useApiKeyAccount';

const provider = openAIApiKeyCardProvider;
const id = provider.id;
const draft = 'synthetic-placeholder';

function ConnectedCard({ adapter }: { adapter: ApiKeyAccountAdapter }) {
  const account = useApiKeyAccountState(adapter);
  return <ApiKeyAccountCard provider={provider} account={account} />;
}

const setup = async () => {
  const adapter: ApiKeyAccountAdapter = {
    status: jest.fn(async () => ({ connected: true })),
    connect: jest.fn(async (): Promise<ApiKeyConnectionResult> => ({
      status: 'connected',
      modelCount: 1,
    })),
    disconnect: jest.fn(async (): Promise<ApiKeyConnectionResult> => ({
      status: 'disconnected',
    })),
  };
  const view = await render(<ConnectedCard adapter={adapter} />);
  const edit = await view.findByTestId(`${id}-edit`);
  await fireEvent.press(edit);
  const input = () => view.getByTestId(`${id}-key`);
  const submit = async () => {
    await fireEvent.changeText(input(), draft);
    await fireEvent.press(view.getByTestId(`${id}-connect`));
  };
  const reopen = async () => {
    await fireEvent.press(view.getByTestId(`${id}-edit`));
    expect(input()).toHaveDisplayValue('');
    expect(view.queryByRole('alert')).toBeNull();
  };
  return { adapter, view, input, submit, reopen };
};

it('closes after a successful replacement and reopens blank', async () => {
  const { adapter, input, view, submit, reopen } = await setup();
  expect(input()).toHaveDisplayValue('');
  await submit();
  expect(adapter.connect).toHaveBeenCalledTimes(1);
  expect(view.queryByTestId(`${id}-key`)).toBeNull();
  expect(view.getByTestId(`${id}-account-connection`)).toHaveTextContent(
    t('apiKeyCard.connected'),
  );
  await reopen();
});

it('keeps a rejected edit open, then dismisses the alert and draft on Cancel', async () => {
  const { adapter, input, view, submit, reopen } = await setup();
  jest.mocked(adapter.connect).mockResolvedValueOnce({
    status: 'failed',
    kind: 'storage',
  });
  await submit();
  expect(view.getByRole('alert')).toHaveTextContent(
    t('apiKeyProvider.saveFailed'),
  );
  expect(input()).toHaveDisplayValue('');
  await fireEvent.changeText(input(), draft);
  await fireEvent.press(view.getByTestId(`${id}-cancel`));
  expect(view.queryByTestId(`${id}-key`)).toBeNull();
  expect(view.queryByRole('alert')).toBeNull();
  expect(adapter.connect).toHaveBeenCalledTimes(1);
  expect(adapter.disconnect).not.toHaveBeenCalled();
  await reopen();
});

it('clears the prior error while the replacement retry is still pending', async () => {
  const { adapter, input, view, submit } = await setup();
  let resolveRetry!: (result: ApiKeyConnectionResult) => void;
  const retry = new Promise<ApiKeyConnectionResult>(resolve => {
    resolveRetry = resolve;
  });
  jest
    .mocked(adapter.connect)
    .mockResolvedValueOnce({ status: 'failed', kind: 'storage' })
    .mockReturnValueOnce(retry);

  await submit();
  expect(view.getByRole('alert')).toHaveTextContent(
    t('apiKeyProvider.saveFailed'),
  );
  await submit();
  expect(adapter.connect).toHaveBeenCalledTimes(2);
  expect(view.queryByRole('alert')).toBeNull();
  expect(input()).toHaveDisplayValue('');
  expect(input().props.editable).toBe(false);

  await act(async () => resolveRetry({ status: 'connected', modelCount: 1 }));
  expect(view.queryByTestId(`${id}-key`)).toBeNull();
  expect(view.queryByRole('alert')).toBeNull();
});
