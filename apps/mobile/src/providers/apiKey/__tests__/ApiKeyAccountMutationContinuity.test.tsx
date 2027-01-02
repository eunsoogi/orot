import '../../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { mockKeychain } from '../testSupport/mockApiKeychain';
import { installDisplayTransitions } from '../../../../test-support/displayTransitions';
import { deferred } from '../../../../test-support/deferred';
import { ApiConnectionError } from '../apiKeyHttp';
import { RegistryApiKeyAccountCard } from '../RegistryApiKeyAccountCard';
import {
  connected,
  workspaceConnectionReplies,
} from '../testSupport/anthropicWorkspaceDispatchFixture';
import type { ApiHttpRequest, ApiHttpResponse } from '../apiKeyProviderTypes';
import { t } from '../../../i18n';

const exerciseTransitions = installDisplayTransitions();
const control = (name: string) => screen.getByTestId(`anthropic-api-${name}`);
const expectConnected = () => {
  expect(control('account-connection')).toHaveTextContent(
    t('apiKeyCard.connected'),
  );
  expect(control('remove')).toBeEnabled();
  expect(screen.queryByTestId('provider-usage-section')).toBeNull();
};
const replace = async () => {
  await fireEvent.press(control('edit'));
  await fireEvent.changeText(control('key'), 'synthetic-replacement');
  await fireEvent.press(control('connect'));
};

beforeEach(() => mockKeychain.items.clear());
afterEach(() => jest.restoreAllMocks());

async function openAccount() {
  const { store, credential: before } = await connected(true);
  const transport = jest.fn(
    async (_request: ApiHttpRequest): Promise<ApiHttpResponse> => {
      throw Error('Unexpected API request');
    },
  );
  await render(
    <RegistryApiKeyAccountCard
      store={store}
      transport={transport}
      hideHeading
    />,
  );
  await screen.findByTestId('anthropic-api-edit');
  expectConnected();
  return { transport, store, before };
}
function scriptReplacement(
  transport: Awaited<ReturnType<typeof openAccount>>['transport'],
) {
  for (const reply of workspaceConnectionReplies(true))
    transport.mockResolvedValueOnce(reply);
}

test.each(['refused', 'network', 'cancelled'] as const)(
  'retains the persisted owner when a replacement is %s',
  async failure => {
    const { transport, store, before } = await openAccount();
    const held = deferred<ApiHttpResponse>();
    transport.mockImplementationOnce(async () => {
      const value = await held.promise;
      if (failure !== 'refused') throw new ApiConnectionError(failure);
      return value;
    });
    await replace();
    await waitFor(() => expect(transport).toHaveBeenCalledTimes(1));
    expect(control('connect')).toBeDisabled();
    await act(async () => held.resolve({ status: 401, json: {} }));
    await waitFor(() => expect(control('error')).toBeVisible());
    if (failure === 'cancelled')
      expect(control('error')).toHaveTextContent(
        t('apiKeyProvider.error.cancelled'),
      );
    expectConnected();
    expect((await store.consentCredential())?.epoch).toBe(before.epoch);
    expect(before.isCurrent()).toBe(true);
    expect(transport).toHaveBeenCalledTimes(1);
    await exerciseTransitions(expectConnected);
  },
);

test('failed disconnect preserves the same persisted owner; later successful disconnect removes it', async () => {
  const { transport, store, before } = await openAccount();
  const held = deferred<void>();
  mockKeychain.module.resetGenericPassword.mockImplementationOnce(async () => {
    await held.promise;
    throw Error('synthetic storage failure');
  });
  await fireEvent.press(control('remove'));
  expect(control('remove')).toBeDisabled();
  await act(async () => held.resolve());
  await waitFor(() => expect(control('error')).toBeVisible());
  await waitFor(expectConnected);
  const current = await store.consentCredential();
  expect(current?.epoch).toBe(before.epoch);
  expect(before.isCurrent()).toBe(false);
  expect(current?.isCurrent()).toBe(true);
  await fireEvent.press(control('remove'));
  await screen.findByTestId('anthropic-api-connect');
  expect(await store.consentCredential()).toBeNull();
  expect(transport).not.toHaveBeenCalled();
});

test('a successfully stored replacement gets a fresh owner for the same workspace', async () => {
  const { transport, store, before } = await openAccount();
  scriptReplacement(transport);
  await replace();
  await waitFor(expectConnected);
  const current = await store.consentCredential();
  expect(current?.epoch).not.toBe(before.epoch);
  expect(current?.anthropicWorkspace).toEqual(before.anthropicWorkspace);
  expect(before.isCurrent()).toBe(false);
  expect(transport.mock.calls.map(([request]) => request.url)).toEqual([
    expect.stringContaining('/models?'),
    expect.stringContaining('/workspaces?'),
    expect.stringContaining('/models?'),
  ]);
});

test('a verified replacement that fails to write requires a fresh persisted witness', async () => {
  const { transport, store, before } = await openAccount();
  scriptReplacement(transport);
  const write = deferred<void>();
  mockKeychain.module.setGenericPassword.mockImplementationOnce(async () => {
    await write.promise;
    throw Error('synthetic storage failure');
  });
  await replace();
  await waitFor(() => expect(transport).toHaveBeenCalledTimes(3));
  expect(control('connect')).toBeDisabled();
  await act(async () => write.resolve());
  await waitFor(() => expect(control('error')).toBeVisible());
  expectConnected();
  expect(before.isCurrent()).toBe(false);
  const current = await store.consentCredential();
  expect(current?.epoch).toBe(before.epoch);
  expect(current?.isCurrent()).toBe(true);
  expect(transport).toHaveBeenCalledTimes(3);
});

test('a false remove acknowledgement retains the owner and requires a fresh witness', async () => {
  const { transport, store, before } = await openAccount();
  mockKeychain.module.resetGenericPassword.mockResolvedValueOnce(false);
  await fireEvent.press(control('remove'));
  await waitFor(() => expect(control('error')).toBeVisible());
  expectConnected();
  expect((await store.consentCredential())?.epoch).toBe(before.epoch);
  expect(before.isCurrent()).toBe(false);
  expect(transport).not.toHaveBeenCalled();
});

test('an unreadable credential after a failed mutation cannot authorize the previous owner', async () => {
  const { transport, store, before } = await openAccount();
  const read = mockKeychain.module.getGenericPassword.getMockImplementation()!;
  mockKeychain.module.resetGenericPassword.mockRejectedValueOnce(
    Error('synthetic failure'),
  );
  mockKeychain.module.getGenericPassword.mockRejectedValue(
    Error('synthetic unavailable owner'),
  );
  try {
    await fireEvent.press(control('remove'));
    await waitFor(() =>
      expect(control('account-connection')).toHaveTextContent(
        t('apiKeyCard.readFailed'),
      ),
    );
    expect(control('edit')).toBeDisabled();
    expect(control('remove')).toBeDisabled();
    expect(screen.queryByTestId('anthropic-api-connect')).toBeNull();
    expect(before.isCurrent()).toBe(false);
    expect(await store.consentCredential()).toBeNull();
    expect(transport).not.toHaveBeenCalled();
  } finally {
    mockKeychain.module.getGenericPassword.mockImplementation(read);
  }
});

test('a concurrent external owner replacement survives a held local attempt', async () => {
  const { transport, store, before } = await openAccount();
  const held = deferred<ApiHttpResponse>();
  transport.mockImplementationOnce(() => held.promise);
  await replace();
  await waitFor(() => expect(transport).toHaveBeenCalledTimes(1));
  await act(async () => store.saveKey('synthetic-other-workspace'));
  const current = await store.consentCredential();
  expect(current?.epoch).not.toBe(before.epoch);
  await act(async () => held.resolve({ status: 401, json: {} }));
  await waitFor(expectConnected);
  expect((await store.consentCredential())?.epoch).toBe(current?.epoch);
  expect(current?.isCurrent()).toBe(true);
  expect(before.isCurrent()).toBe(false);
  expect(transport).toHaveBeenCalledTimes(1);
});

test('an external failed write restores the same persisted owner with a fresh witness', async () => {
  const { transport, store, before } = await openAccount();
  mockKeychain.module.setGenericPassword.mockRejectedValueOnce(
    Error('synthetic storage failure'),
  );
  await act(async () => {
    await expect(store.saveKey('synthetic-next')).rejects.toThrow();
  });
  await waitFor(expectConnected);
  expect(before.isCurrent()).toBe(false);
  const current = await store.consentCredential();
  expect(current?.epoch).toBe(before.epoch);
  expect(current?.isCurrent()).toBe(true);
  expect(transport).not.toHaveBeenCalled();
});
